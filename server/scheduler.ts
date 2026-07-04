import fs from 'fs';
import path from 'path';
import { db, Product, ScrapeHistoryItem } from './database.js';
import { scrapeCategory } from './scraper.js';
import { scoreProduct } from './scoring.js';
import { checkIsDuplicate } from './duplicate.js';
import { publishToReddit, checkPostingEligibility } from './reddit.js';
import { logMessage } from './logger.js';

const OUTPUT_DIR = path.join(process.cwd(), 'output');
const REPORTS_DIR = path.join(OUTPUT_DIR, 'reports');

// Ensure reports directory exists
if (!fs.existsSync(REPORTS_DIR)) {
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
}

interface SchedulerConfig {
  scanIntervalMinutes: number;
  postingWindowStartHour: number;
  postingWindowEndHour: number;
  randomizedPosting: boolean;
  maxPostsPerDay: number;
  randomDelayMaxSeconds: number;
}

interface AppConfig {
  mode: 'dry_run' | 'manual' | 'automatic';
  maxPostsPerDay: number;
  cooldownHoursBetweenBrands: number;
  autoRunScheduler: boolean;
}

function loadConfig<T>(filename: string): T {
  const filePath = path.join(process.cwd(), 'config', filename);
  const content = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(content) as T;
}

export interface HealthCheckStatus {
  healthy: boolean;
  internet: boolean;
  configFiles: boolean;
  database: boolean;
  redditCreds: 'configured' | 'default_sandbox' | 'missing';
  outputFolders: boolean;
  scrapers: boolean;
  errors: string[];
}

/**
 * Runs a pre-flight system integrity health check (Section 19).
 */
export async function runHealthCheck(): Promise<HealthCheckStatus> {
  const status: HealthCheckStatus = {
    healthy: true,
    internet: false,
    configFiles: true,
    database: true,
    redditCreds: 'configured',
    outputFolders: true,
    scrapers: true,
    errors: [],
  };

  // 1. Check Internet
  try {
    const res = await fetch('https://www.google.com', { method: 'HEAD' });
    status.internet = res.ok;
  } catch {
    status.internet = false;
    status.healthy = false;
    status.errors.push('No internet connection detected or connection timed out.');
  }

  // 2. Check Configuration files
  const requiredConfigs = [
    'app.json',
    'reddit.json',
    'scraper.json',
    'scheduler.json',
    'categories.json',
    'brands.json',
    'scoring.json',
    'affiliate.json',
  ];
  for (const f of requiredConfigs) {
    if (!fs.existsSync(path.join(process.cwd(), 'config', f))) {
      status.configFiles = false;
      status.healthy = false;
      status.errors.push(`Missing configuration file: config/${f}`);
    }
  }

  // 3. Check database folders
  const dbFolder = path.join(OUTPUT_DIR, 'db');
  if (!fs.existsSync(dbFolder)) {
    status.database = false;
    status.errors.push('Database folder was missing, will be auto-created during next action.');
  }

  // 4. Check Reddit credentials
  try {
    const reddit = loadConfig<any>('reddit.json');
    if (!reddit.clientId || reddit.clientId === 'your-reddit-client-id') {
      status.redditCreds = 'default_sandbox';
    } else {
      status.redditCreds = 'configured';
    }
  } catch {
    status.redditCreds = 'missing';
    status.healthy = false;
    status.errors.push('Reddit credentials configuration could not be loaded.');
  }

  // 5. Output structure checks
  const requiredFolders = ['logs', 'reports', 'screenshots', 'failed_html'];
  for (const f of requiredFolders) {
    if (!fs.existsSync(path.join(OUTPUT_DIR, f))) {
      status.outputFolders = false;
      status.errors.push(`Output subdirectory missing: output/${f}`);
    }
  }

  return status;
}

/**
 * Executes a comprehensive scrape, evaluation, scoring, and queuing sequence for a specific category.
 */
export async function runCategoryPipeline(categoryId: string): Promise<ScrapeHistoryItem> {
  const startTime = Date.now();
  const scrapeId = `scr_${Math.random().toString(36).substring(2, 9)}`;
  logMessage('scheduler', `Triggering pipeline for category: '${categoryId}' [Scrape ID: ${scrapeId}]`);

  // Run Scraper to fetch raw normalized products
  const rawProducts = await scrapeCategory(categoryId);
  let scanned = rawProducts.length;
  let accepted = 0;
  let rejected = 0;
  let errors = 0;

  const validProducts: Product[] = [];

  for (const product of rawProducts) {
    try {
      // 1. Scoring & Hard Filters Check
      const evaluation = scoreProduct(product);
      product.dealScore = evaluation.score;

      if (!evaluation.passed) {
        product.status = 'rejected';
        product.rejectionReason = evaluation.reason || 'Failed hard scoring filters';
        db.saveProducts([product]);
        rejected++;
        logMessage('scheduler', `Product ${product.brand} - ${product.name} (ID: ${product.productId}) rejected: ${product.rejectionReason}`);
        continue;
      }

      // 2. Duplicate Detection Check
      const dupCheck = checkIsDuplicate(product);
      if (dupCheck.isDuplicate) {
        product.status = 'rejected';
        product.rejectionReason = dupCheck.reason || 'Duplicate product detected';
        db.saveProducts([product]);
        rejected++;
        logMessage('scheduler', `Product ${product.brand} - ${product.name} (ID: ${product.productId}) rejected: ${product.rejectionReason}`);
        continue;
      }

      // 3. Score is High Enough - Accepted & Queue Item Added
      product.status = 'queued';
      validProducts.push(product);
      db.saveProducts([product]);
      db.addDealToQueue(product.productId);
      accepted++;
      logMessage('scheduler', `Product ${product.brand} - ${product.name} (ID: ${product.productId}) passed evaluation! Score: ${product.dealScore}/100. Queued.`);
    } catch (err) {
      errors++;
      logMessage('errors', `Failed evaluating product ${product.productId}: ${(err as Error).message}`);
    }
  }

  const durationSeconds = Math.round((Date.now() - startTime) / 1000);
  const historyItem: ScrapeHistoryItem = {
    scrapeId,
    categoryId,
    timestamp: new Date().toISOString(),
    productsScanned: scanned,
    dealsAccepted: accepted,
    dealsRejected: rejected,
    errorsCount: errors,
    durationSeconds,
  };

  db.addScrapeHistory(historyItem);
  logMessage('scheduler', `Completed pipeline for '${categoryId}'. Scanned: ${scanned}, Accepted: ${accepted}, Rejected: ${rejected}, Duration: ${durationSeconds}s`);

  // Generate updated report immediately
  generateDailyHtmlReport();

  return historyItem;
}

/**
 * Sweeps all enabled categories in order.
 */
export async function runAllCategoriesPipeline(): Promise<void> {
  const categories = loadConfig<any[]>('categories.json');
  const enabledCategories = categories.filter((c) => c.enabled);

  logMessage('scheduler', `Starting global scrape pipeline. ${enabledCategories.length} categories enabled.`);

  for (const cat of enabledCategories) {
    try {
      await runCategoryPipeline(cat.id);
    } catch (err) {
      logMessage('errors', `Pipeline crash on category ${cat.id}: ${(err as Error).message}`);
    }
  }

  // If in automatic mode, dispatch publication queue right after
  const appConfig = loadConfig<AppConfig>('app.json');
  if (appConfig.mode === 'automatic') {
    await processQueueAutomatically();
  }
}

/**
 * Pulls from the publication queue and publishes top deals automatically (respecting constraints).
 */
export async function processQueueAutomatically(): Promise<number> {
  logMessage('scheduler', 'Automatic queue publication trigger requested. Processing pending items...');
  const pending = db.getPendingDealQueue();
  if (pending.length === 0) {
    logMessage('scheduler', 'No pending deals in queue to publish.');
    return 0;
  }

  // Load products to sort by Deal Score descending
  const products = db.getProducts();
  const pendingWithProducts = pending
    .map((item) => ({
      item,
      product: products.find((p) => p.productId === item.productId),
    }))
    .filter((x) => x.product !== undefined && x.product.status === 'queued')
    .sort((a, b) => (b.product?.dealScore || 0) - (a.product?.dealScore || 0));

  let publishedCount = 0;

  for (const item of pendingWithProducts) {
    const prod = item.product!;
    
    // Validate posting window
    const schedulerConfig = loadConfig<SchedulerConfig>('scheduler.json');
    const currentHour = new Date().getHours();
    if (currentHour < schedulerConfig.postingWindowStartHour || currentHour >= schedulerConfig.postingWindowEndHour) {
      logMessage('scheduler', `Posting window is closed (${schedulerConfig.postingWindowStartHour}:00 - ${schedulerConfig.postingWindowEndHour}:00). Skipping post.`);
      break;
    }

    // Safety check eligibility before dispatching
    const eligibility = checkPostingEligibility(prod);
    if (!eligibility.allowed) {
      logMessage('scheduler', `Queue item ${prod.productId} delayed: ${eligibility.reason}`);
      continue;
    }

    // If randomized posting is enabled, add a randomized delay
    if (schedulerConfig.randomizedPosting && schedulerConfig.randomDelayMaxSeconds > 0) {
      const delayMs = Math.floor(Math.random() * schedulerConfig.randomDelayMaxSeconds) * 1000;
      logMessage('scheduler', `Applying randomized scheduler post delay of ${Math.round(delayMs / 1000)} seconds...`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    const result = await publishToReddit(prod.productId);
    if (result.success) {
      db.updateQueueItemStatus(prod.productId, 'published');
      publishedCount++;
    } else {
      db.updateQueueItemStatus(prod.productId, 'failed', result.error);
    }
  }

  if (publishedCount > 0) {
    generateDailyHtmlReport();
  }

  return publishedCount;
}

/**
 * Generates an elegant, fully responsive HTML daily report (Section 18).
 */
export function generateDailyHtmlReport(): string {
  const products = db.getProducts();
  const posted = db.getPostedProducts();
  const history = db.getScrapeHistory();
  const queue = db.getDealQueue();

  const totalScanned = products.length;
  const totalAccepted = queue.length;
  const totalRejected = products.filter((p) => p.status === 'rejected').length;
  const totalPosted = posted.length;

  // Render Category stats rows
  const categorySummaryRows = history
    .map((h) => `
      <tr class="border-b border-slate-800 text-slate-300">
        <td class="p-3 text-sm font-semibold">${h.categoryId.toUpperCase()}</td>
        <td class="p-3 text-sm font-mono text-center">${h.productsScanned}</td>
        <td class="p-3 text-sm font-mono text-center text-green-400 font-bold">${h.dealsAccepted}</td>
        <td class="p-3 text-sm font-mono text-center text-red-400">${h.dealsRejected}</td>
        <td class="p-3 text-sm font-mono text-center">${h.durationSeconds}s</td>
        <td class="p-3 text-xs text-slate-500">${new Date(h.timestamp).toLocaleString()}</td>
      </tr>
    `)
    .join('');

  // Render recent deals accepted
  const recentAcceptedDeals = products
    .filter((p) => p.status === 'queued' || p.status === 'posted')
    .slice(-10)
    .map((p) => `
      <div class="bg-slate-900 border border-slate-800 p-4 rounded-xl flex items-center justify-between gap-4">
        <div class="flex items-center gap-4">
          <img src="${p.imageUrl}" class="w-12 h-12 object-cover rounded-lg border border-slate-800" />
          <div>
            <div class="text-sm font-bold text-white">${p.brand} - ${p.name}</div>
            <div class="text-xs text-slate-500 uppercase tracking-wider font-semibold">${p.category} • ID: ${p.productId}</div>
          </div>
        </div>
        <div class="text-right">
          <span class="text-xs bg-emerald-500/10 text-emerald-400 font-bold px-2 py-1 rounded-full border border-emerald-500/20">Score ${p.dealScore}</span>
          <div class="text-xs text-slate-400 mt-1">₹${p.price} <span class="line-through text-slate-600">₹${p.mrp}</span></div>
        </div>
      </div>
    `)
    .join('');

  // Render recent rejections
  const recentRejections = products
    .filter((p) => p.status === 'rejected')
    .slice(-10)
    .map((p) => `
      <tr class="border-b border-slate-800 text-slate-400">
        <td class="p-3 text-xs font-mono">${p.productId}</td>
        <td class="p-3 text-sm text-slate-300 font-semibold">${p.brand} ${p.name}</td>
        <td class="p-3 text-xs text-red-400">${p.rejectionReason || 'Hard Filter Rejection'}</td>
        <td class="p-3 text-xs text-slate-500">${new Date(p.scrapeTimestamp).toLocaleTimeString()}</td>
      </tr>
    `)
    .join('');

  const todayStr = new Date().toISOString().split('T')[0];

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>DealPilot Daily Report - ${todayStr}</title>
      <script src="https://cdn.tailwindcss.com"></script>
      <style>
        body { background-color: #070809; font-family: system-ui, -apple-system, sans-serif; }
      </style>
    </head>
    <body class="p-8 text-slate-200">
      <div class="max-w-6xl mx-auto">
        
        <!-- Header -->
        <header class="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-8 border-b border-slate-800 pb-6">
          <div>
            <span class="text-xs text-blue-500 font-bold uppercase tracking-widest">Automation Pipeline Activity</span>
            <h1 class="text-3xl font-black text-white tracking-tight mt-1">DealPilot Daily Audit Report</h1>
            <p class="text-sm text-slate-500 font-medium">Auto-generated compilation: ${new Date().toLocaleString()}</p>
          </div>
          <div class="flex items-center gap-3">
            <span class="px-3 py-1 bg-green-500/10 text-green-400 text-xs font-bold rounded-full border border-green-500/20">SYSTEM HEALTHY</span>
            <span class="text-xs text-slate-400 italic">Version 1.0</span>
          </div>
        </header>

        <!-- KPI Metrics Grid -->
        <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
          <div class="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <div class="text-xs text-slate-500 font-bold uppercase tracking-wider">Products Scanned</div>
            <div class="text-3xl font-black text-white mt-1">${totalScanned}</div>
            <div class="text-[10px] text-slate-400 mt-2">Historical Database Items</div>
          </div>
          <div class="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <div class="text-xs text-slate-500 font-bold uppercase tracking-wider text-green-400">Deals Accepted</div>
            <div class="text-3xl font-black text-green-400 mt-1">${totalAccepted}</div>
            <div class="text-[10px] text-slate-400 mt-2">Queued & Active</div>
          </div>
          <div class="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <div class="text-xs text-slate-500 font-bold uppercase tracking-wider text-red-400">Deals Rejected</div>
            <div class="text-3xl font-black text-red-500 mt-1">${totalRejected}</div>
            <div class="text-[10px] text-slate-400 mt-2">Deduplicated & Filtered</div>
          </div>
          <div class="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <div class="text-xs text-slate-500 font-bold uppercase tracking-wider text-blue-400">Reddit Posts</div>
            <div class="text-3xl font-black text-blue-400 mt-1">${totalPosted}</div>
            <div class="text-[10px] text-slate-400 mt-2">Published with affiliate tags</div>
          </div>
        </div>

        <!-- Scraping Pipeline History -->
        <div class="bg-slate-900 border border-slate-800 rounded-2xl p-6 mb-8">
          <h2 class="text-lg font-bold text-white mb-4">Scraper Run Summary</h2>
          <div class="overflow-x-auto">
            <table class="w-full text-left">
              <thead>
                <tr class="border-b border-slate-800 text-slate-500 text-xs font-bold uppercase">
                  <th class="p-3">Category</th>
                  <th class="p-3 text-center">Scanned</th>
                  <th class="p-3 text-center">Accepted</th>
                  <th class="p-3 text-center">Rejected</th>
                  <th class="p-3 text-center">Duration</th>
                  <th class="p-3">Timestamp</th>
                </tr>
              </thead>
              <tbody>
                ${categorySummaryRows || '<tr><td colspan="6" class="p-6 text-center text-slate-500 text-sm">No scraper runs recorded in today\'s period.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <!-- Top Accepted Deals -->
          <div class="bg-slate-900 border border-slate-800 rounded-2xl p-6">
            <h2 class="text-lg font-bold text-white mb-4">Top Deals Queued / Accepted</h2>
            <div class="flex flex-col gap-3">
              ${recentAcceptedDeals || '<p class="text-slate-500 text-sm text-center py-6">No deals accepted currently.</p>'}
            </div>
          </div>

          <!-- Rejected Deals Reason Breakdown -->
          <div class="bg-slate-900 border border-slate-800 rounded-2xl p-6">
            <h2 class="text-lg font-bold text-white mb-4">Audit Rejection Reasons</h2>
            <div class="overflow-x-auto">
              <table class="w-full text-left">
                <thead>
                  <tr class="border-b border-slate-800 text-slate-500 text-xs font-bold uppercase">
                    <th class="p-3">ID</th>
                    <th class="p-3">Name</th>
                    <th class="p-3">Rejection Reason</th>
                    <th class="p-3">Time</th>
                  </tr>
                </thead>
                <tbody>
                  ${recentRejections || '<tr><td colspan="4" class="p-6 text-center text-slate-500 text-sm">All scanned items passed verification. No rejections!</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <footer class="text-center text-slate-600 text-xs mt-12 py-6 border-t border-slate-800">
          DealPilot Phase 1 MVP Core Framework • Designed for Myntra to Reddit pipelines.
        </footer>
      </div>
    </body>
    </html>
  `;

  // Save report to disk
  const reportPath = path.join(REPORTS_DIR, `report_${todayStr}.html`);
  fs.writeFileSync(reportPath, html, 'utf8');
  return html;
}

// Background scheduler interval hook
let schedulerTimer: NodeJS.Timeout | null = null;

export function startScheduler() {
  const schedulerConfig = loadConfig<SchedulerConfig>('scheduler.json');
  const appConfig = loadConfig<AppConfig>('app.json');

  if (!appConfig.autoRunScheduler) {
    logMessage('scheduler', 'Auto-run scheduler is disabled in app.json. Operating in manual trigger mode only.');
    return;
  }

  if (schedulerTimer) {
    clearInterval(schedulerTimer);
  }

  const intervalMs = schedulerConfig.scanIntervalMinutes * 60 * 1000;
  logMessage('scheduler', `Starting automation background runner. Sweeping categories every ${schedulerConfig.scanIntervalMinutes} minutes.`);

  // First run
  runAllCategoriesPipeline().catch((err) => logMessage('errors', `Failed background loop start: ${err.message}`));

  schedulerTimer = setInterval(() => {
    runAllCategoriesPipeline().catch((err) => logMessage('errors', `Failed running background scheduler sweep: ${err.message}`));
  }, intervalMs);
}

export function stopScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
    logMessage('scheduler', 'Background automation runner stopped.');
  }
}
