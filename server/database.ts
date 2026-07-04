import fs from 'fs';
import path from 'path';
import { logMessage } from './logger.js';

const DB_DIR = path.join(process.cwd(), 'output', 'db');

// Ensure database directory exists
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}

// Data models as defined in the spec
export interface Product {
  productId: string;
  name: string;
  brand: string;
  category: string;
  price: number;
  mrp: number;
  discount: number;
  rating: number;
  reviewCount: number;
  imageUrl: string;
  canonicalUrl: string;
  affiliateUrl: string;
  availability: string; // "in_stock", "low_stock", "out_of_stock"
  scrapeTimestamp: string;
  dealScore: number;
  status: 'idle' | 'queued' | 'posted' | 'rejected';
  rejectionReason?: string;
  fingerprintHash: string;
}

export interface PriceRecord {
  productId: string;
  price: number;
  timestamp: string;
}

export interface PostedProduct {
  productId: string;
  redditPostId: string;
  postedTimestamp: string;
  title: string;
  redditUrl: string;
}

export interface DealQueueItem {
  productId: string;
  queueTimestamp: string;
  status: 'pending' | 'published' | 'failed';
  error?: string;
}

export interface ScrapeHistoryItem {
  scrapeId: string;
  categoryId: string;
  timestamp: string;
  productsScanned: number;
  dealsAccepted: number;
  dealsRejected: number;
  errorsCount: number;
  durationSeconds: number;
}

// Low-level helper to read and write JSON files
function readTable<T>(tableName: string): T[] {
  const filePath = path.join(DB_DIR, `${tableName}.json`);
  if (!fs.existsSync(filePath)) {
    return [];
  }
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(content) as T[];
  } catch (err) {
    logMessage('database', `Failed to read table ${tableName}: ${(err as Error).message}`);
    return [];
  }
}

function writeTable<T>(tableName: string, data: T[]) {
  const filePath = path.join(DB_DIR, `${tableName}.json`);
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    logMessage('database', `Failed to write table ${tableName}: ${(err as Error).message}`);
  }
}

// Database API Functions
export const db = {
  // --- Products ---
  getProducts(): Product[] {
    return readTable<Product>('products');
  },

  getProductById(productId: string): Product | undefined {
    return this.getProducts().find((p) => p.productId === productId);
  },

  saveProducts(products: Product[]) {
    const existing = this.getProducts();
    const productMap = new Map(existing.map((p) => [p.productId, p]));

    for (const p of products) {
      productMap.set(p.productId, p);
    }

    writeTable('products', Array.from(productMap.values()));
    logMessage('database', `Saved ${products.length} products to database`);
  },

  updateProductStatus(productId: string, status: Product['status'], extra: Partial<Product> = {}) {
    const products = this.getProducts();
    const idx = products.findIndex((p) => p.productId === productId);
    if (idx !== -1) {
      products[idx] = { ...products[idx], status, ...extra };
      writeTable('products', products);
      logMessage('database', `Updated product ${productId} status to ${status}`);
    }
  },

  // --- Price History ---
  getPriceHistory(productId?: string): PriceRecord[] {
    const history = readTable<PriceRecord>('price_history');
    if (productId) {
      return history.filter((r) => r.productId === productId);
    }
    return history;
  },

  addPriceRecord(productId: string, price: number) {
    const history = this.getPriceHistory();
    const timestamp = new Date().toISOString();
    history.push({ productId, price, timestamp });
    writeTable('price_history', history);
    logMessage('database', `Recorded price history for product ${productId}: ₹${price}`);
  },

  getLowestHistoricalPrice(productId: string): number | null {
    const records = this.getPriceHistory(productId);
    if (records.length === 0) return null;
    return Math.min(...records.map((r) => r.price));
  },

  // --- Posted Products ---
  getPostedProducts(): PostedProduct[] {
    return readTable<PostedProduct>('posted_products');
  },

  isProductPosted(productId: string): boolean {
    return this.getPostedProducts().some((p) => p.productId === productId);
  },

  addPostedProduct(posted: PostedProduct) {
    const list = this.getPostedProducts();
    list.push(posted);
    writeTable('posted_products', list);
    logMessage('database', `Marked product ${posted.productId} as posted to Reddit (${posted.redditPostId})`);

    // Also update product status
    this.updateProductStatus(posted.productId, 'posted');
  },

  // --- Deal Queue ---
  getDealQueue(): DealQueueItem[] {
    return readTable<DealQueueItem>('deal_queue');
  },

  getPendingDealQueue(): DealQueueItem[] {
    return this.getDealQueue().filter((q) => q.status === 'pending');
  },

  addDealToQueue(productId: string) {
    const queue = this.getDealQueue();
    // Prevent duplicates in queue
    if (queue.some((q) => q.productId === productId && q.status === 'pending')) {
      return;
    }
    queue.push({
      productId,
      queueTimestamp: new Date().toISOString(),
      status: 'pending',
    });
    writeTable('deal_queue', queue);
    logMessage('database', `Added product ${productId} to the publication queue`);

    // Update product status
    this.updateProductStatus(productId, 'queued');
  },

  updateQueueItemStatus(productId: string, status: DealQueueItem['status'], error?: string) {
    const queue = this.getDealQueue();
    const idx = queue.findIndex((q) => q.productId === productId && q.status === 'pending');
    if (idx !== -1) {
      queue[idx].status = status;
      if (error) queue[idx].error = error;
      writeTable('deal_queue', queue);
      logMessage('database', `Updated queue item ${productId} status to ${status}`);
    }
  },

  clearQueue() {
    const queue = this.getDealQueue();
    const pending = queue.filter(q => q.status === 'pending');
    for (const item of pending) {
      this.updateProductStatus(item.productId, 'idle');
    }
    writeTable('deal_queue', []);
    logMessage('database', `Cleared deal queue`);
  },

  // --- Scrape History ---
  getScrapeHistory(): ScrapeHistoryItem[] {
    return readTable<ScrapeHistoryItem>('scrape_history');
  },

  addScrapeHistory(item: ScrapeHistoryItem) {
    const history = this.getScrapeHistory();
    history.push(item);
    writeTable('scrape_history', history);
    logMessage('database', `Recorded scrape history for category ${item.categoryId}: ${item.dealsAccepted} deals accepted`);
  },

  // --- Reset Entire Database (For testing) ---
  resetDatabase() {
    writeTable('products', []);
    writeTable('price_history', []);
    writeTable('posted_products', []);
    writeTable('deal_queue', []);
    writeTable('scrape_history', []);
    logMessage('database', 'Database has been fully reset');
  },
};
