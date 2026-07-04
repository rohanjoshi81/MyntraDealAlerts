import fs from 'fs';
import path from 'path';
import { Product, db } from './database.js';
import { logMessage } from './logger.js';

interface ScoringConfig {
  weights: {
    discount: number;
    rating: number;
    reviews: number;
    brand: number;
    historicalPrice: number;
    categoryPriority: number;
  };
  hardFilters: {
    minRating: number;
    minReviews: number;
    minDiscount: number;
    minPrice: number;
    maxPrice: number;
    requireImage: boolean;
    requirePrice: boolean;
    requireInStock: boolean;
  };
  penalties: {
    lowStock: number;
    suspiciousPricing: number;
    unknownBrand: number;
  };
}

interface BrandConfig {
  tiers: {
    A: { points: number; brands: string[] };
    B: { points: number; brands: string[] };
    C: { points: number; description: string };
  };
}

interface CategoryConfigItem {
  id: string;
  name: string;
  url: string;
  priority: number;
  enabled: boolean;
}

function loadJSON<T>(filename: string): T {
  const filePath = path.join(process.cwd(), 'config', filename);
  const content = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(content) as T;
}

export interface ScoringResult {
  passed: boolean;
  score: number;
  reason?: string;
  breakdown: {
    discountScore: number;
    ratingScore: number;
    reviewScore: number;
    brandScore: number;
    historyScore: number;
    categoryScore: number;
    penalties: number;
  };
}

/**
 * Evaluates a product against configuration rules and calculates its Deal Score.
 */
export function scoreProduct(product: Product): ScoringResult {
  const scoring = loadJSON<ScoringConfig>('scoring.json');
  const brands = loadJSON<BrandConfig>('brands.json');
  const categories = loadJSON<CategoryConfigItem[]>('categories.json');

  const { weights, hardFilters, penalties } = scoring;

  // --- 1. Apply Hard Filters ---
  if (hardFilters.requirePrice && (!product.price || product.price <= 0)) {
    return createFailedResult('Missing or invalid price');
  }
  if (hardFilters.requireImage && (!product.imageUrl || product.imageUrl.trim() === '')) {
    return createFailedResult('Missing product image URL');
  }
  if (hardFilters.requireInStock && product.availability === 'out_of_stock') {
    return createFailedResult('Product is out of stock');
  }
  if (product.price < hardFilters.minPrice) {
    return createFailedResult(`Price (₹${product.price}) is below configured minimum of ₹${hardFilters.minPrice}`);
  }
  if (product.price > hardFilters.maxPrice) {
    return createFailedResult(`Price (₹${product.price}) is above configured maximum of ₹${hardFilters.maxPrice}`);
  }
  if (product.discount < hardFilters.minDiscount) {
    return createFailedResult(`Discount (${product.discount}%) is below minimum threshold of ${hardFilters.minDiscount}%`);
  }
  if (product.rating < hardFilters.minRating) {
    return createFailedResult(`Rating (${product.rating}) is below minimum of ${hardFilters.minRating}`);
  }
  if (product.reviewCount < hardFilters.minReviews) {
    return createFailedResult(`Review count (${product.reviewCount}) is below minimum of ${hardFilters.minReviews}`);
  }

  // --- 2. Calculate Weighted Score Components ---
  
  // A. Discount Component (Base points proportional to discount %)
  // E.g., 50% discount * 0.8 weight = 40 points
  const discountScore = Math.min(product.discount * weights.discount, 80);

  // B. Rating Component
  // E.g., (rating - 3.5) * 5.0 weight * 2
  const ratingDiff = Math.max(0, product.rating - 3.5);
  const ratingScore = Math.min(ratingDiff * weights.rating * 5, 25);

  // C. Review Count Component (Logarithmic scale so massive review counts don't break the scale)
  // E.g., ln(reviews) * weights.reviews
  const reviewScore = Math.min(Math.log(Math.max(1, product.reviewCount)) * weights.reviews * 10, 15);

  // D. Brand Tier Component
  let brandPoints = 0;
  let isUnknownBrand = true;
  const brandNameLower = product.brand.toLowerCase().trim();

  if (brands.tiers.A.brands.some((b) => b.toLowerCase() === brandNameLower)) {
    brandPoints = brands.tiers.A.points;
    isUnknownBrand = false;
  } else if (brands.tiers.B.brands.some((b) => b.toLowerCase() === brandNameLower)) {
    brandPoints = brands.tiers.B.points;
    isUnknownBrand = false;
  }
  const brandScore = brandPoints * weights.brand;

  // E. Historical Price Component (Bonus score)
  let historyScore = 0;
  const lowestHistory = db.getLowestHistoricalPrice(product.productId);
  if (lowestHistory !== null) {
    if (product.price <= lowestHistory) {
      historyScore = weights.historicalPrice; // Max historical price bonus
    } else if (product.price <= lowestHistory * 1.05) {
      historyScore = weights.historicalPrice * 0.5; // Near lowest price bonus
    }
  } else {
    // No history yet, give a moderate starting bonus to stimulate first posts
    historyScore = weights.historicalPrice * 0.3;
  }

  // F. Category Priority Component
  const catConfig = categories.find((c) => c.id === product.category);
  const catPriority = catConfig ? catConfig.priority : 5;
  const categoryScore = catPriority * weights.categoryPriority;

  // --- 3. Penalties ---
  let appliedPenalties = 0;
  if (product.availability === 'low_stock') {
    appliedPenalties += penalties.lowStock;
  }
  if (isUnknownBrand) {
    appliedPenalties += penalties.unknownBrand;
  }
  // Suspicious pricing: e.g., if MRP is insanely high compared to price (>90% discount without high ratings)
  if (product.discount > 85 && product.rating < 4.0) {
    appliedPenalties += penalties.suspiciousPricing;
  }

  // --- 4. Sum up and Normalize ---
  let totalScore = discountScore + ratingScore + reviewScore + brandScore + historyScore + categoryScore + appliedPenalties;
  
  // Bound score strictly between 0 and 100
  totalScore = Math.max(0, Math.min(100, Math.round(totalScore)));

  return {
    passed: true,
    score: totalScore,
    breakdown: {
      discountScore: Math.round(discountScore),
      ratingScore: Math.round(ratingScore),
      reviewScore: Math.round(reviewScore),
      brandScore: Math.round(brandScore),
      historyScore: Math.round(historyScore),
      categoryScore: Math.round(categoryScore),
      penalties: appliedPenalties,
    },
  };
}

function createFailedResult(reason: string): ScoringResult {
  return {
    passed: false,
    score: 0,
    reason,
    breakdown: {
      discountScore: 0,
      ratingScore: 0,
      reviewScore: 0,
      brandScore: 0,
      historyScore: 0,
      categoryScore: 0,
      penalties: 0,
    },
  };
}
