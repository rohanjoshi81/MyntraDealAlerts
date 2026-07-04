import fs from 'fs';
import path from 'path';
import express from 'express';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';

// Load environment variables
dotenv.config();

import { db } from './server/database.js';
import { logMessage, getMemoryLogs, clearLogs, LogCategory } from './server/logger.js';
import { runHealthCheck, runCategoryPipeline, runAllCategoriesPipeline, processQueueAutomatically, startScheduler, stopScheduler } from './server/scheduler.js';
import { publishToReddit, renderTemplate } from './server/reddit.js';

const app = express();
const PORT = 3000;

app.use(express.json());

// Enable CORS for ease of access
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Serve output assets like screenshots, reports, failed HTML for visual verification
app.use('/output', express.static(path.join(process.cwd(), 'output')));

// --- API Endpoints ---

// Get active mode and general stats
app.get('/api/status', async (req, res) => {
  try {
    const health = await runHealthCheck();
    
    // Load config state
    const appConfigPath = path.join(process.cwd(), 'config', 'app.json');
    const appConfig = JSON.parse(fs.readFileSync(appConfigPath, 'utf8'));

    const products = db.getProducts();
    const queue = db.getPendingDealQueue();
    const posted = db.getPostedProducts();

    res.json({
      health,
      appMode: appConfig.mode,
      autoRunScheduler: appConfig.autoRunScheduler,
      stats: {
        totalScanned: products.length,
        pendingQueue: queue.length,
        totalPosted: posted.length,
        totalRejected: products.filter(p => p.status === 'rejected').length,
      }
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Read any config file
app.get('/api/config/:type', (req, res) => {
  const { type } = req.params;
  const filePath = path.join(process.cwd(), 'config', `${type}.json`);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: `Config type '${type}' not found.` });
  }
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    res.json(JSON.parse(content));
  } catch (err) {
    res.status(500).json({ error: `Failed reading config: ${(err as Error).message}` });
  }
});

// Save any config file
app.put('/api/config/:type', (req, res) => {
  const { type } = req.params;
  const filePath = path.join(process.cwd(), 'config', `${type}.json`);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: `Config type '${type}' not found.` });
  }
  try {
    fs.writeFileSync(filePath, JSON.stringify(req.body, null, 2), 'utf8');
    logMessage('scheduler', `Config file updated successfully via administration console: config/${type}.json`);
    
    // Re-initialize scheduler if app or scheduler configs are updated
    if (type === 'app' || type === 'scheduler') {
      logMessage('scheduler', 'Configuration updates detected. Restarting automation scheduler...');
      stopScheduler();
      startScheduler();
    }

    res.json({ success: true, message: `Saved config/${type}.json` });
  } catch (err) {
    res.status(500).json({ error: `Failed writing config: ${(err as Error).message}` });
  }
});

// Retrieve Products list
app.get('/api/products', (req, res) => {
  try {
    res.json(db.getProducts());
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Retrieve Queue list
app.get('/api/queue', (req, res) => {
  try {
    const queue = db.getDealQueue();
    const products = db.getProducts();
    
    // Load reddit config to pre-render Title and Body for manual copy
    let redditConfig: any = null;
    try {
      const redditConfigPath = path.join(process.cwd(), 'config', 'reddit.json');
      redditConfig = JSON.parse(fs.readFileSync(redditConfigPath, 'utf8'));
    } catch (e) {
      logMessage('errors', `Failed to load reddit config for pre-rendering: ${(e as Error).message}`);
    }

    const fullQueue = queue.map((q) => {
      const product = products.find((p) => p.productId === q.productId);
      let renderedTitle = '';
      let renderedBody = '';
      if (product && redditConfig) {
        renderedTitle = renderTemplate(redditConfig.titleTemplate, product, product.dealScore);
        renderedBody = renderTemplate(redditConfig.textTemplate, product, product.dealScore);
      }
      return { ...q, product, renderedTitle, renderedBody };
    });
    res.json(fullQueue);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Retrieve Scrape History
app.get('/api/history', (req, res) => {
  try {
    res.json(db.getScrapeHistory());
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Retrieve Logs
app.get('/api/logs', (req, res) => {
  const category = req.query.category as LogCategory | undefined;
  const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 100;
  res.json(getMemoryLogs(category, limit));
});

// Clear Logs
app.post('/api/logs/clear', (req, res) => {
  clearLogs();
  logMessage('scheduler', 'Active session console logs cleared.');
  res.json({ success: true });
});

// Trigger a global sweep of all enabled categories immediately
app.post('/api/trigger-scan', async (req, res) => {
  logMessage('scheduler', 'Admin console requested manual global scanning pipeline execution.');
  try {
    // Run asynchronously to prevent API timeout
    runAllCategoriesPipeline().catch((err) => {
      logMessage('errors', `Background global pipeline failed: ${err.message}`);
    });
    res.json({ success: true, message: 'Global scan pipeline started in the background.' });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Trigger scan for a specific category
app.post('/api/trigger-scan/:categoryId', async (req, res) => {
  const { categoryId } = req.params;
  logMessage('scheduler', `Admin console requested manual sweep of category: '${categoryId}'`);
  try {
    const historyItem = await runCategoryPipeline(categoryId);
    res.json({ success: true, historyItem });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Manually publish a queued product to Reddit
app.post('/api/queue/publish/:productId', async (req, res) => {
  const { productId } = req.params;
  logMessage('scheduler', `Admin console requested manual Reddit publish dispatch for product ${productId}`);
  try {
    const result = await publishToReddit(productId);
    if (result.success) {
      db.updateQueueItemStatus(productId, 'published');
      res.json({ success: true, url: result.url });
    } else {
      db.updateQueueItemStatus(productId, 'failed', result.error);
      res.status(400).json({ success: false, error: result.error });
    }
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Manually mark a product as published (e.g. when published manually)
app.post('/api/queue/mark-published/:productId', (req, res) => {
  const { productId } = req.params;
  const { title, redditUrl } = req.body;
  logMessage('scheduler', `Admin console marked product ${productId} as manually published`);
  try {
    db.updateQueueItemStatus(productId, 'published');
    
    const product = db.getProductById(productId);
    if (product) {
      db.addPostedProduct({
        productId: product.productId,
        redditPostId: `t3_manual_${Math.floor(Math.random() * 900000) + 100000}`,
        postedTimestamp: new Date().toISOString(),
        title: title || product.name,
        redditUrl: redditUrl || 'https://reddit.com',
      });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Clear publications queue
app.post('/api/queue/clear', (req, res) => {
  try {
    db.clearQueue();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Reset entire database
app.post('/api/database/reset', (req, res) => {
  try {
    db.resetDatabase();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// --- Front-end Integration (Vite Middleware in development / express.static in production) ---

if (process.env.NODE_ENV !== 'production') {
  logMessage('scheduler', 'Mounting Vite Dev Server Middleware for front-end interface...');
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);
} else {
  logMessage('scheduler', 'Serving built front-end assets statically from dist...');
  app.use(express.static(path.join(process.cwd(), 'dist')));
  app.get('*', (req, res) => {
    res.sendFile(path.join(process.cwd(), 'dist', 'index.html'));
  });
}

// Start API server and auto-scheduler
app.listen(PORT, () => {
  logMessage('scheduler', `========================================================`);
  logMessage('scheduler', `DealPilot v1.0 Framework active and running on Port ${PORT}`);
  logMessage('scheduler', `========================================================`);
  
  // Kickstart Scheduler Loop
  startScheduler();
});
