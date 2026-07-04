import crypto from 'crypto';
import { db, Product } from './database.js';
import { logMessage } from './logger.js';

/**
 * Generates a unique product fingerprint hash based on core attributes
 * as specified in Section 11 of the MVP Specification.
 */
export function generateFingerprintHash(name: string, brand: string, mrp: number, imageUrl: string): string {
  const normName = name.trim().toLowerCase();
  const normBrand = brand.trim().toLowerCase();
  const normMrp = Number(mrp).toFixed(2);
  const normImage = imageUrl.trim().toLowerCase();

  const dataStr = `${normBrand}|${normName}|${normMrp}|${normImage}`;
  return crypto.createHash('sha256').update(dataStr).digest('hex');
}

export interface DuplicateCheckResult {
  isDuplicate: boolean;
  reason?: string;
}

/**
 * Checks if a product is a duplicate based on multiple parameters:
 * 1. Product ID
 * 2. Canonical URL
 * 3. Fingerprint Hash
 * 4. Existing Queue
 * 5. Previously Posted History
 */
export function checkIsDuplicate(product: Product): DuplicateCheckResult {
  const posted = db.getPostedProducts();
  const queue = db.getDealQueue(); // Includes pending, published, failed
  const products = db.getProducts();

  // Check previously posted items (Reddit history)
  for (const post of posted) {
    if (post.productId === product.productId) {
      return { isDuplicate: true, reason: `Product ID (${product.productId}) already posted to Reddit` };
    }
  }

  // Check pending deal queue
  const pendingQueue = queue.filter((q) => q.status === 'pending');
  for (const qItem of pendingQueue) {
    if (qItem.productId === product.productId) {
      return { isDuplicate: true, reason: `Product ID (${product.productId}) is already waiting in the Deal Queue` };
    }
  }

  // Check by Canonical URL or Fingerprint Hash in already posted or queued products
  for (const post of posted) {
    const postProduct = products.find((p) => p.productId === post.productId);
    if (postProduct) {
      if (postProduct.canonicalUrl === product.canonicalUrl) {
        return { isDuplicate: true, reason: `URL already posted: ${product.canonicalUrl}` };
      }
      if (postProduct.fingerprintHash === product.fingerprintHash) {
        return { isDuplicate: true, reason: `Product Fingerprint Hash already posted (${product.brand} - ${product.name})` };
      }
    }
  }

  for (const qItem of pendingQueue) {
    const queueProduct = products.find((p) => p.productId === qItem.productId);
    if (queueProduct) {
      if (queueProduct.canonicalUrl === product.canonicalUrl) {
        return { isDuplicate: true, reason: `URL already in queue: ${product.canonicalUrl}` };
      }
      if (queueProduct.fingerprintHash === product.fingerprintHash) {
        return { isDuplicate: true, reason: `Product Fingerprint Hash already in queue (${product.brand} - ${product.name})` };
      }
    }
  }

  return { isDuplicate: false };
}
