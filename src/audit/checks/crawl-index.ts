import type { ParsedHtmlDocument } from '../html-parser.js';
import { getMetaContent } from '../html-parser.js';
import { createFinding } from '../scoring.js';
import type { AuditFinding, AuditMode, RobotsAnalysis } from '../types.js';

export interface CrawlIndexContext {
  mode: AuditMode;
  target: string;
  doc: ParsedHtmlDocument;
  robots: RobotsAnalysis;
  sitemapXml?: string;
  sitemapBytes?: number;
  hasStatic404?: boolean;
  soft404Status?: number;
  httpCanonicalHeader?: string;
  redirectHops?: number;
  redirectStatus?: number;
}

const STAGING_HOST_PATTERN = /(^|\.)(staging|dev|test|preview|local)\./i;
const TURKISH_OR_ENCODED_PATTERN = /[çğıöşüÇĞİÖŞÜ]|%(?:c3|c4|c5)/i;

export function runCrawlAndIndexChecks(ctx: CrawlIndexContext): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const { doc, robots } = ctx;

  // --- C1: Crawlability & Sitemap ---
  if (!robots.present) {
    findings.push(
      createFinding({
        code: 'ROBOTS_MISSING',
        category: 'crawlability',
        severity: 'high',
        evidence: 'confirmed',
        message: 'robots.txt was not found.',
        fix: 'Generate a valid robots.txt with a Sitemap directive using "npx ngx-seo-kit generate".',
        fixableByNgxSeoKit: true,
      }),
    );
  } else {
    if (robots.blocksAll) {
      findings.push(
        createFinding({
          code: 'ROBOTS_DISALLOW_ALL',
          category: 'crawlability',
          severity: 'critical',
          evidence: 'confirmed',
          message: 'robots.txt blocks all crawlers with "User-agent: *" and "Disallow: /".',
          fix: 'Remove "Disallow: /" from the wildcard User-agent group before production.',
          risk: 3,
          fixableByNgxSeoKit: true,
        }),
      );
    }
    if (robots.blocksRenderAssets.length > 0) {
      findings.push(
        createFinding({
          code: 'ROBOTS_BLOCKS_RENDER_ASSETS',
          category: 'crawlability',
          severity: 'critical',
          evidence: 'confirmed',
          message: `robots.txt disallows render-critical assets: ${robots.blocksRenderAssets.join(', ')}.`,
          fix: 'Allow CSS, JS, and image directories in robots.txt so Googlebot can render the page.',
          risk: 3,
        }),
      );
    }
    if (robots.sitemaps.length === 0) {
      findings.push(
        createFinding({
          code: 'ROBOTS_NO_SITEMAP',
          category: 'crawlability',
          severity: 'medium',
          evidence: 'best-practice',
          message: 'robots.txt does not declare a Sitemap: directive.',
          fix: 'Add "Sitemap: https://<your-domain>/sitemap.xml" to robots.txt.',
          fixableByNgxSeoKit: true,
        }),
      );
    }
  }

  if (!ctx.sitemapXml) {
    findings.push(
      createFinding({
        code: 'SITEMAP_MISSING',
        category: 'crawlability',
        severity: 'high',
        evidence: 'confirmed',
        message: 'sitemap.xml was not found.',
        fix: 'Generate sitemap.xml via "npx ngx-seo-kit generate" and serve it at /sitemap.xml.',
        fixableByNgxSeoKit: true,
      }),
    );
  } else {
    const hasRootTag = /<(urlset|sitemapindex)\b/i.test(ctx.sitemapXml);
    const locs = [...ctx.sitemapXml.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/gi)].map((m) =>
      (m[1] ?? '').trim(),
    );
    if (!hasRootTag || locs.length === 0) {
      findings.push(
        createFinding({
          code: 'SITEMAP_MISSING',
          category: 'crawlability',
          severity: 'high',
          evidence: 'confirmed',
          message: 'sitemap.xml is invalid or contains zero <loc> entries.',
          fix: 'Regenerate a valid XML sitemap with at least one canonical URL.',
          fixableByNgxSeoKit: true,
        }),
      );
    } else {
      const invalidLocs = locs.filter(
        (loc) =>
          !loc.startsWith('https://') ||
          loc.includes('localhost') ||
          loc.includes('127.0.0.1'),
      );
      if (invalidLocs.length > 0) {
        findings.push(
          createFinding({
            code: 'SITEMAP_URL_INVALID',
            category: 'crawlability',
            severity: 'high',
            evidence: 'confirmed',
            message: `sitemap.xml contains ${invalidLocs.length} non-HTTPS or localhost URL(s) (e.g. "${invalidLocs[0]}").`,
            fix: 'Ensure every <loc> in sitemap.xml uses your production https:// origin.',
            fixableByNgxSeoKit: true,
          }),
        );
      }
      const sitemapBytes = ctx.sitemapBytes ?? Buffer.byteLength(ctx.sitemapXml, 'utf8');
      if (locs.length > 50_000 || sitemapBytes > 50 * 1024 * 1024) {
        findings.push(
          createFinding({
            code: 'SITEMAP_LIMIT_EXCEEDED',
            category: 'crawlability',
            severity: 'high',
            evidence: 'confirmed',
            message: `sitemap.xml exceeds the 50,000 URL or 50 MB limit (${locs.length} URLs, ${formatKb(sitemapBytes)}).`,
            fix: 'Split URLs across multiple sitemaps referenced by a <sitemapindex>.',
          }),
        );
      }
    }
  }

  if (doc.htmlBytes > 2 * 1024 * 1024) {
    findings.push(
      createFinding({
        code: 'HTML_EXCEEDS_2MB',
        category: 'crawlability',
        severity: 'critical',
        evidence: 'confirmed',
        message: `HTML size (${formatKb(doc.htmlBytes)}) exceeds Googlebot's 2 MB fetch cap.`,
        fix: 'Remove inline base64 images, oversized inline CSS/state, or bloated markup so HTML stays well under 2 MB.',
      }),
    );
  } else if (doc.htmlBytes > 1024 * 1024) {
    findings.push(
      createFinding({
        code: 'HTML_EXCEEDS_2MB',
        category: 'crawlability',
        severity: 'medium',
        evidence: 'confirmed',
        message: `HTML size (${formatKb(doc.htmlBytes)}) is approaching Googlebot's 2 MB fetch cap.`,
        fix: 'Trim inline styles/state payloads to keep raw HTML lightweight (< 250 KB ideal).',
      }),
    );
  }

  if (ctx.mode === 'build' && ctx.hasStatic404 === false) {
    findings.push(
      createFinding({
        code: 'STATIC_404_PAGE_MISSING',
        category: 'crawlability',
        severity: 'medium',
        evidence: 'confirmed',
        message: 'Static build directory has no root 404.html file.',
        fix: 'Add a 404.html page in your static output so GitHub/Cloudflare Pages serves real HTTP 404 responses.',
      }),
    );
  }

  if (ctx.mode === 'live' && ctx.soft404Status !== undefined && ctx.soft404Status < 400) {
    findings.push(
      createFinding({
        code: 'SOFT_404_DETECTED',
        category: 'crawlability',
        severity: 'critical',
        evidence: 'confirmed',
        message: `Non-existent probe URL returned HTTP ${ctx.soft404Status} instead of 404/410 (Soft 404).`,
        fix: 'Configure your server/SSR route fallback to return HTTP 404 for unknown URLs.',
      }),
    );
  }

  // --- C2: Indexability, Canonical & URL Hygiene ---
  const canonicals = doc.links.filter((link) => link.rel.split(/\s+/).includes('canonical'));
  const robotsMeta = (getMetaContent(doc, 'robots', 'name') ?? '').toLowerCase();
  const hasNoindex = /\bnoindex\b/.test(robotsMeta);

  if (canonicals.length === 0) {
    findings.push(
      createFinding({
        code: 'CANONICAL_MISSING',
        category: 'indexability',
        severity: 'high',
        evidence: 'confirmed',
        message: 'Missing <link rel="canonical"> tag.',
        fix: 'Configure metadata.canonical / siteUrl via provideNgxSeo() so every page renders a self-referencing HTTPS canonical.',
        risk: 2,
        fixableByNgxSeoKit: true,
      }),
    );
  } else if (canonicals.length > 1) {
    findings.push(
      createFinding({
        code: 'CANONICAL_MULTIPLE',
        category: 'indexability',
        severity: 'critical',
        evidence: 'confirmed',
        message: `Found ${canonicals.length} canonical link tags; conflicting canonicals may be ignored by search engines.`,
        fix: 'Keep a single <link rel="canonical"> tag managed by ngx-seo-kit.',
        risk: 3,
        fixableByNgxSeoKit: true,
      }),
    );
  } else {
    const href = canonicals[0]!.href.trim();
    if (!href.startsWith('https://')) {
      findings.push(
        createFinding({
          code: 'CANONICAL_NOT_ABSOLUTE_HTTPS',
          category: 'indexability',
          severity: 'high',
          evidence: 'confirmed',
          message: `Canonical URL "${href}" is not an absolute https:// URL.`,
          fix: 'Set canonical to a full https:// URL.',
          fixableByNgxSeoKit: true,
        }),
      );
    }
    if (ctx.httpCanonicalHeader && ctx.httpCanonicalHeader !== href) {
      findings.push(
        createFinding({
          code: 'HTTP_LINK_CANONICAL_CONFLICT',
          category: 'indexability',
          severity: 'high',
          evidence: 'confirmed',
          message: `HTTP Link canonical ("${ctx.httpCanonicalHeader}") conflicts with HTML canonical ("${href}").`,
          fix: 'Ensure HTTP Link header and HTML <link rel="canonical"> point to the exact same URL.',
          risk: 3,
        }),
      );
    }
    checkUrlHygiene(href, 'canonical', findings);
  }

  if (hasNoindex) {
    findings.push(
      createFinding({
        code: 'META_NOINDEX_PRESENT',
        category: 'indexability',
        severity: 'critical',
        evidence: 'confirmed',
        message: `<meta name="robots" content="${robotsMeta}"> prevents indexing.`,
        fix: 'Remove noindex if this page is meant to be indexed in production.',
        risk: 3,
      }),
    );
    if (canonicals.length > 0) {
      findings.push(
        createFinding({
          code: 'CANONICAL_NOINDEX_CONFLICT',
          category: 'indexability',
          severity: 'high',
          evidence: 'confirmed',
          message: 'Page combines both noindex and a canonical tag.',
          fix: 'Use either noindex (for non-indexable pages) or canonical (for indexable consolidation), not both.',
          risk: 3,
        }),
      );
    }
  }

  if (ctx.mode === 'live') {
    if ((ctx.redirectHops ?? 0) > 1) {
      findings.push(
        createFinding({
          code: 'REDIRECT_CHAIN_OR_LOOP',
          category: 'indexability',
          severity: 'high',
          evidence: 'confirmed',
          message: `Target URL required ${ctx.redirectHops} redirect hops before reaching the final page.`,
          fix: 'Collapse redirect chains into a single 301 redirect directly to the canonical URL.',
          risk: 3,
        }),
      );
    }
    if (ctx.redirectStatus === 302 || ctx.redirectStatus === 307) {
      findings.push(
        createFinding({
          code: 'REDIRECT_TEMP_302_ON_CANONICAL',
          category: 'indexability',
          severity: 'medium',
          evidence: 'confirmed',
          message: `Canonical redirect used temporary HTTP ${ctx.redirectStatus} instead of permanent 301/308.`,
          fix: 'Use HTTP 301 (or 308) for permanent protocol/host canonicalization.',
          risk: 2,
        }),
      );
    }
  }

  return findings;
}

function checkUrlHygiene(urlString: string, source: string, findings: AuditFinding[]): void {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return;
  }

  if (STAGING_HOST_PATTERN.test(parsed.hostname)) {
    findings.push(
      createFinding({
        code: 'STAGING_DOMAIN_LEAK',
        category: 'indexability',
        severity: 'critical',
        evidence: 'confirmed',
        message: `${source} points to a staging/dev host: "${parsed.hostname}".`,
        fix: 'Replace staging/dev hostnames with your production domain before deploying.',
        fixableByNgxSeoKit: true,
      }),
    );
  }

  if (
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    urlString.length > 100
  ) {
    findings.push(
      createFinding({
        code: 'URL_HYGIENE_ISSUES',
        category: 'indexability',
        severity: 'medium',
        evidence: 'best-practice',
        message: `${source} URL "${urlString}" is either localhost or exceeds 100 characters.`,
        fix: 'Use a clean, concise production URL under 100 characters.',
      }),
    );
  }

  if (TURKISH_OR_ENCODED_PATTERN.test(parsed.pathname)) {
    findings.push(
      createFinding({
        code: 'URL_NON_ASCII_TURKISH_SLUG',
        category: 'indexability',
        severity: 'medium',
        evidence: 'best-practice',
        message: `${source} path "${parsed.pathname}" contains non-ASCII or percent-encoded characters.`,
        fix: 'Use lowercase ASCII hyphenated slugs (e.g. "urunler" instead of "ürünler").',
      }),
    );
  }
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}
