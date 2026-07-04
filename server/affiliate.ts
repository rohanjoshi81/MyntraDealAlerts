import fs from 'fs';
import path from 'path';

interface AffiliateConfig {
  affiliateTag: string;
  urlTemplate: string;
  shortenLinks: boolean;
}

function loadAffiliateConfig(): AffiliateConfig {
  const filePath = path.join(process.cwd(), 'config', 'affiliate.json');
  const content = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(content) as AffiliateConfig;
}

/**
 * Transforms a standard Myntra canonical URL into a custom tracked affiliate link.
 */
export function generateAffiliateUrl(canonicalUrl: string): string {
  const config = loadAffiliateConfig();
  const { affiliateTag } = config;

  try {
    const urlObj = new URL(canonicalUrl);
    urlObj.searchParams.set('utm_source', 'ugc_affiliate');
    
    const isStudioPost = canonicalUrl.includes('/studio/') || canonicalUrl.includes('/studiopost/');
    if (isStudioPost) {
      urlObj.searchParams.set('utm_medium', 'social_share_ugc_post');
      urlObj.searchParams.set('share', 'true');
    } else {
      urlObj.searchParams.set('utm_medium', 'social_share_pdp');
    }
    
    urlObj.searchParams.set('utm_campaign', affiliateTag);
    urlObj.searchParams.set('affiliate_id', affiliateTag);
    
    return urlObj.toString();
  } catch (e) {
    // Fallback if URL parsing fails
    const separator = canonicalUrl.includes('?') ? '&' : '?';
    const isStudioPost = canonicalUrl.includes('/studio/') || canonicalUrl.includes('/studiopost/');
    const medium = isStudioPost ? 'social_share_ugc_post' : 'social_share_pdp';
    let url = `${canonicalUrl}${separator}utm_source=ugc_affiliate&utm_medium=${medium}&utm_campaign=${affiliateTag}&affiliate_id=${affiliateTag}`;
    if (isStudioPost && !url.includes('share=true')) {
      url += '&share=true';
    }
    return url;
  }
}
