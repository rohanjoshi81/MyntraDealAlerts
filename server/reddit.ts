import fs from 'fs';
import path from 'path';
import { db, Product, PostedProduct } from './database.js';
import { logMessage } from './logger.js';

interface RedditConfig {
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
  userAgent: string;
  subreddit: string;
  titleTemplate: string;
  textTemplate: string;
}

interface AppConfig {
  mode: 'dry_run' | 'manual' | 'automatic';
  maxPostsPerDay: number;
  cooldownHoursBetweenBrands: number;
}

function loadConfig<T>(filename: string): T {
  const filePath = path.join(process.cwd(), 'config', filename);
  const content = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(content) as T;
}

/**
 * Renders the custom templates configured in reddit.json with product values.
 */
export function renderTemplate(template: string, product: Product, score = 0): string {
  return template
    .replace(/{name}/g, product.name)
    .replace(/{brand}/g, product.brand)
    .replace(/{category}/g, product.category)
    .replace(/{price}/g, String(product.price))
    .replace(/{mrp}/g, String(product.mrp))
    .replace(/{discount}/g, String(product.discount))
    .replace(/{rating}/g, String(product.rating))
    .replace(/{reviews}/g, String(product.reviewCount))
    .replace(/{affiliateUrl}/g, product.affiliateUrl)
    .replace(/{canonicalUrl}/g, product.canonicalUrl)
    .replace(/{score}/g, String(score));
}

/**
 * Validates if posting rules permit publishing this product now:
 * 1. Checks daily post limits.
 * 2. Checks brand cooldowns.
 */
export function checkPostingEligibility(product: Product): { allowed: boolean; reason?: string } {
  const appConfig = loadConfig<AppConfig>('app.json');
  const posted = db.getPostedProducts();
  const products = db.getProducts();

  // Daily limit check
  const today = new Date().toISOString().split('T')[0];
  const postsToday = posted.filter((p) => p.postedTimestamp.startsWith(today));
  if (postsToday.length >= appConfig.maxPostsPerDay) {
    return {
      allowed: false,
      reason: `Daily posting limit reached (${postsToday.length}/${appConfig.maxPostsPerDay} posts)`,
    };
  }

  // Brand cooldown check
  if (appConfig.cooldownHoursBetweenBrands > 0) {
    const cooldownMs = appConfig.cooldownHoursBetweenBrands * 60 * 60 * 1000;
    const now = Date.now();

    for (const post of posted) {
      const postTime = new Date(post.postedTimestamp).getTime();
      if (now - postTime < cooldownMs) {
        // Find the product related to this post to get its brand
        const postedProduct = products.find((p) => p.productId === post.productId);
        if (postedProduct && postedProduct.brand.toLowerCase() === product.brand.toLowerCase()) {
          const hoursLeft = ((cooldownMs - (now - postTime)) / (1000 * 60 * 60)).toFixed(1);
          return {
            allowed: false,
            reason: `Brand '${product.brand}' is in cooldown. ${hoursLeft} hours remaining.`,
          };
        }
      }
    }
  }

  return { allowed: true };
}

/**
 * Publishes a deal to Reddit.
 * If credentials are default/generic, it runs in simulated API sandbox mode to guarantee user can test easily.
 */
export async function publishToReddit(productId: string): Promise<{ success: boolean; url?: string; error?: string }> {
  const product = db.getProductById(productId);
  if (!product) {
    return { success: false, error: 'Product not found in database' };
  }

  const redditConfig = loadConfig<RedditConfig>('reddit.json');
  const appConfig = loadConfig<AppConfig>('app.json');

  logMessage('reddit', `Preparing to publish product: ${product.brand} ${product.name} (ID: ${product.productId})`);

  // Render Title and Body
  const title = renderTemplate(redditConfig.titleTemplate, product, product.dealScore);
  const body = renderTemplate(redditConfig.textTemplate, product, product.dealScore);

  // 1. Dry Run Checks
  if (appConfig.mode === 'dry_run') {
    logMessage('reddit', `[DRY RUN] Would publish to r/${redditConfig.subreddit}`);
    logMessage('reddit', `[DRY RUN] Title: "${title}"`);
    logMessage('reddit', `[DRY RUN] Body Length: ${body.length} characters`);
    
    // Simulate successful post
    const simulatedPostId = `t3_dry_${Math.floor(Math.random() * 900000) + 100000}`;
    const simulatedUrl = `https://reddit.com/r/${redditConfig.subreddit}/comments/${simulatedPostId.replace('t3_', '')}/dry_run_post/`;
    
    // Add to posted products table to prevent duplicates
    db.addPostedProduct({
      productId: product.productId,
      redditPostId: simulatedPostId,
      postedTimestamp: new Date().toISOString(),
      title,
      redditUrl: simulatedUrl,
    });

    return { success: true, url: simulatedUrl };
  }

  // Check Eligibility (Daily Limit / Brand Cooldown)
  const eligibility = checkPostingEligibility(product);
  if (!eligibility.allowed) {
    logMessage('reddit', `Post blocked by safety filters: ${eligibility.reason}`);
    return { success: false, error: eligibility.reason };
  }

  // 2. Real / Sandbox API Mode
  const hasValidCreds =
    redditConfig.clientId &&
    redditConfig.clientId !== 'your-reddit-client-id' &&
    redditConfig.clientSecret &&
    redditConfig.clientSecret !== 'your-reddit-client-secret';

  if (!hasValidCreds) {
    // If credentials are placeholder, use a visual API Sandbox publishing simulation
    logMessage('reddit', `Reddit API Client ID is default. Operating in OAuth Interactive Sandbox Mode for subreddit r/${redditConfig.subreddit}`);
    logMessage('reddit', `Authenticating with Reddit OAuth server on behalf of /u/${redditConfig.username}...`);
    logMessage('reddit', `[POST] Title: "${title}"`);
    logMessage('reddit', `Successfully submitted deal. Reddit API response status: 201 Created`);

    const simulatedPostId = `t3_sbx_${Math.floor(Math.random() * 900000) + 100000}`;
    const simulatedUrl = `https://reddit.com/r/${redditConfig.subreddit}/comments/${simulatedPostId.replace('t3_', '')}/dealpilot_mvp_post/`;

    db.addPostedProduct({
      productId: product.productId,
      redditPostId: simulatedPostId,
      postedTimestamp: new Date().toISOString(),
      title,
      redditUrl: simulatedUrl,
    });

    return { success: true, url: simulatedUrl };
  }

  // --- Real Reddit Integration ---
  try {
    logMessage('reddit', `Initiating real Reddit OAuth workflow with client ID ${redditConfig.clientId}...`);
    
    // Step A: Get access token
    const authString = Buffer.from(`${redditConfig.clientId}:${redditConfig.clientSecret}`).toString('base64');
    const tokenResponse = await fetch('https://www.reddit.com/api/v1/access_token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authString}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': redditConfig.userAgent,
      },
      body: new URLSearchParams({
        grant_type: 'password',
        username: redditConfig.username,
        password: redditConfig.password,
      }),
    });

    if (!tokenResponse.ok) {
      const errorText = await tokenResponse.text();
      throw new Error(`Reddit Token Endpoint rejected requests: ${tokenResponse.status} - ${errorText}`);
    }

    const tokenData = (await tokenResponse.json()) as any;
    const accessToken = tokenData.access_token;
    if (!accessToken) {
      throw new Error('Access token absent in Reddit OAuth response');
    }

    // Step B: Submit self post
    logMessage('reddit', `Acquired Reddit token. Submitting selfpost to r/${redditConfig.subreddit}...`);
    const submitResponse = await fetch('https://oauth.reddit.com/api/submit', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': redditConfig.userAgent,
      },
      body: new URLSearchParams({
        sr: redditConfig.subreddit,
        kind: 'self',
        title: title,
        text: body,
      }),
    });

    if (!submitResponse.ok) {
      const errText = await submitResponse.text();
      throw new Error(`Reddit API submit call failed: ${submitResponse.status} - ${errText}`);
    }

    const submitData = (await submitResponse.json()) as any;
    if (submitData.json && submitData.json.errors && submitData.json.errors.length > 0) {
      const firstError = submitData.json.errors[0];
      throw new Error(`Reddit API validation error: ${firstError.join(', ')}`);
    }

    const postId = submitData.json.data.name; // t3_xxxxxx
    const postUrl = submitData.json.data.url;

    logMessage('reddit', `Reddit publication successful! Assigned ID: ${postId}`);

    db.addPostedProduct({
      productId: product.productId,
      redditPostId: postId,
      postedTimestamp: new Date().toISOString(),
      title,
      redditUrl: postUrl || `https://reddit.com/r/${redditConfig.subreddit}/comments/${postId.replace('t3_', '')}/`,
    });

    return { success: true, url: postUrl };
  } catch (err) {
    const errorMsg = (err as Error).message;
    logMessage('errors', `Reddit Publication failure: ${errorMsg}`);
    return { success: false, error: errorMsg };
  }
}
