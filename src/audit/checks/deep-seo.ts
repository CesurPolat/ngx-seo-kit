import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { ParsedHtmlDocument } from '../html-parser.js';
import { getMetaContent } from '../html-parser.js';
import { createFinding } from '../scoring.js';
import type { AuditFinding, AuditMode, InspectedImage } from '../types.js';

export interface DeepSeoContext {
  mode: AuditMode;
  rawHtml: string;
  doc: ParsedHtmlDocument;
  inspectedImages: readonly InspectedImage[];
  cssContents?: readonly string[];
  svgFiles?: ReadonlyArray<{ path: string; bytes: number; content: string }>;
  pdfFiles?: ReadonlyArray<{ path: string; bytes: number }>;
  sitemapXml?: string;
  hasIndexNowKey?: boolean;
  etag?: string;
  lastModified?: string;
  varyHeader?: string;
  contentEncoding?: string;
}

const GENERIC_IMG_NAME = /(?:^|\/)(?:img[_-]?\d+|screenshot[\w-]*|image\d+|resim\d+|photo\d+|untitled[\w-]*)\.[a-z0-9]+$/i;
const GENERIC_ANCHORS = new Set([
  'click here',
  'read more',
  'more',
  'here',
  'learn more',
  'tıkla',
  'tıklayın',
  'detay',
  'detaylar',
  'devamı',
  'daha fazla',
]);
const INVISIBLE_WATERMARK_PATTERN = /[\u200B\u200C\u200D\u2060\u202F]/;

export async function runDeepSeoChecks(ctx: DeepSeoContext): Promise<AuditFinding[]> {
  const findings: AuditFinding[] = [];
  const { rawHtml, doc } = ctx;

  // --- C1: Deep Crawlability ---
  if (ctx.sitemapXml) {
    const lastmods = [...ctx.sitemapXml.matchAll(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/gi)].map(
      (m) => m[1] ?? '',
    );
    if (lastmods.length >= 5 && new Set(lastmods).size === 1) {
      findings.push(
        createFinding({
          code: 'SITEMAP_LASTMOD_ALL_IDENTICAL',
          category: 'crawlability',
          severity: 'low',
          evidence: 'best-practice',
          message: `All ${lastmods.length} <lastmod> entries in sitemap.xml share the exact same timestamp ("${lastmods[0]}").`,
          fix: 'Set <lastmod> per route from real content modification dates instead of one build timestamp.',
        }),
      );
    }
  }

  const hugePdfs = (ctx.pdfFiles ?? []).filter((pdf) => pdf.bytes > 64 * 1024 * 1024);
  if (hugePdfs.length > 0) {
    findings.push(
      createFinding({
        code: 'PDF_EXCEEDS_64MB',
        category: 'crawlability',
        severity: 'medium',
        evidence: 'confirmed',
        message: `${hugePdfs.length} PDF file(s) exceed Googlebot's 64 MB limit (e.g. ${hugePdfs[0]!.path}).`,
        fix: 'Compress or split PDFs so each file stays under 64 MB.',
      }),
    );
  }

  if (ctx.hasIndexNowKey === false) {
    findings.push(
      createFinding({
        code: 'INDEXNOW_KEY_MISSING',
        category: 'crawlability',
        severity: 'info',
        evidence: 'best-practice',
        message: 'No IndexNow verification key file detected in root (optional for Bing/Yandex/Copilot instant indexing).',
        fix: 'Add an IndexNow key file and notify via "npx ngx-seo-kit indexnow" on deploy.',
      }),
    );
  }

  // --- C3: Deep Metadata & SERP ---
  const firstH1 = doc.headings.find((h) => h.level === 1)?.text;
  if (doc.title && firstH1) {
    const titleTokens = tokenizeWords(doc.title);
    const h1Tokens = tokenizeWords(firstH1);
    const overlap = [...titleTokens].filter((token) => h1Tokens.has(token)).length;
    if (titleTokens.size >= 3 && h1Tokens.size >= 2 && overlap === 0) {
      findings.push(
        createFinding({
          code: 'TITLE_H1_MISMATCH',
          category: 'metadata',
          severity: 'low',
          evidence: 'confirmed',
          message: `<title> ("${doc.title.slice(0, 50)}") and <h1> ("${firstH1.slice(0, 50)}") share no common keywords (higher Google Title Rewrite risk).`,
          fix: 'Align the primary topic terms between <title> and <h1>.',
        }),
      );
    }
  }

  const robotsMeta = (getMetaContent(doc, 'robots', 'name') ?? '').toLowerCase();
  if (!robotsMeta.includes('max-image-preview:large')) {
    findings.push(
      createFinding({
        code: 'DISCOVER_MAX_IMAGE_PREVIEW_MISSING',
        category: 'metadata',
        severity: 'low',
        evidence: 'confirmed',
        message: 'Missing <meta name="robots" content="max-image-preview:large"> (recommended for Google Discover large cards).',
        fix: 'Include max-image-preview:large in robots meta if you want large image previews in Search/Discover.',
      }),
    );
  }

  // --- C6: Deep Performance & Media ---
  const largeNoSrcset = ctx.inspectedImages.filter(
    (img) => (img.naturalWidth ?? 0) > 600 && !doc.images.find((i) => i.src === img.src)?.srcset,
  );
  if (largeNoSrcset.length > 0) {
    findings.push(
      createFinding({
        code: 'IMG_RESPONSIVE_SRCSET_MISSING',
        category: 'performance',
        severity: 'low',
        evidence: 'best-practice',
        message: `${largeNoSrcset.length} wide image(s) (> 600px) lack responsive srcset/sizes (e.g. ${largeNoSrcset[0]!.src}).`,
        fix: 'Add srcset/sizes or NgOptimizedImage responsive loaders so mobile devices download smaller images.',
      }),
    );
  }

  const nonLazyBelowFold = doc.images.filter(
    (img, index) => index >= 3 && img.loading !== 'lazy' && img.fetchpriority !== 'high',
  );
  if (nonLazyBelowFold.length >= 3) {
    findings.push(
      createFinding({
        code: 'IMG_BELOW_FOLD_NOT_LAZY',
        category: 'performance',
        severity: 'low',
        evidence: 'best-practice',
        message: `${nonLazyBelowFold.length} below-the-fold <img> element(s) are missing loading="lazy".`,
        fix: 'Add loading="lazy" and decoding="async" to below-the-fold images to save initial bandwidth.',
      }),
    );
  }

  const usesGoogleFonts = /fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(rawHtml);
  const hasFontPreconnect = doc.links.some(
    (l) => l.rel.includes('preconnect') && /fonts\.gstatic\.com/i.test(l.href),
  );
  if (usesGoogleFonts && !hasFontPreconnect) {
    findings.push(
      createFinding({
        code: 'PRECONNECT_FONT_MISSING',
        category: 'performance',
        severity: 'low',
        evidence: 'confirmed',
        message: 'Google Fonts detected without <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>.',
        fix: 'Add a preconnect hint for fonts.gstatic.com to reduce font handshake latency.',
      }),
    );
  }

  const allCss = [
    ...[...rawHtml.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1] ?? ''),
    ...(ctx.cssContents ?? []),
  ].join('\n');

  if (/@font-face\s*\{[^}]*\}/i.test(allCss)) {
    const missingSwap = [...allCss.matchAll(/@font-face\s*\{([^}]*)\}/gi)].some(
      (m) => !/font-display\s*:\s*(swap|optional|fallback)/i.test(m[1] ?? ''),
    );
    if (missingSwap) {
      findings.push(
        createFinding({
          code: 'FONT_DISPLAY_SWAP_MISSING',
          category: 'performance',
          severity: 'low',
          evidence: 'best-practice',
          message: '@font-face rule detected without font-display: swap or optional (FOIT/CLS risk).',
          fix: 'Add "font-display: swap;" inside @font-face declarations.',
        }),
      );
    }
  }

  if (/@keyframes\b[\s\S]*?\{[\s\S]*?\b(?:top|left|right|bottom|width|height|margin)\s*:/i.test(allCss)) {
    findings.push(
      createFinding({
        code: 'CSS_LAYOUT_ANIMATION_CLS',
        category: 'performance',
        severity: 'low',
        evidence: 'best-practice',
        message: 'CSS @keyframes animates layout properties (top/left/width/height/margin) instead of transform/opacity.',
        fix: 'Animate transform and opacity on the compositor thread to avoid layout thrashing and CLS.',
      }),
    );
  }

  const bloatedSvgs = (ctx.svgFiles ?? []).filter(
    (svg) =>
      svg.bytes > 50 * 1024 ||
      /xmlns:inkscape|sodipodi:|<metadata\b/i.test(svg.content),
  );
  if (bloatedSvgs.length > 0) {
    findings.push(
      createFinding({
        code: 'SVG_UNOPTIMIZED_BLOAT',
        category: 'performance',
        severity: 'low',
        evidence: 'best-practice',
        message: `${bloatedSvgs.length} SVG file(s) exceed 50 KB or contain editor metadata (e.g. ${bloatedSvgs[0]!.path}).`,
        fix: 'Optimize SVG files with SVGO to strip editor metadata and redundant paths.',
      }),
    );
  }

  if (ctx.mode === 'live' && !ctx.etag && !ctx.lastModified) {
    findings.push(
      createFinding({
        code: 'LIVE_CONDITIONAL_GET_304_MISSING',
        category: 'performance',
        severity: 'low',
        evidence: 'confirmed',
        message: 'Live response lacks both ETag and Last-Modified headers (no 304 Not Modified support).',
        fix: 'Enable ETag or Last-Modified headers so crawlers can revalidate unchanged pages cheaply.',
      }),
    );
  }

  // --- C7: Deep On-Page, Accessibility & Content Hygiene ---
  const nonSemanticClicks = (rawHtml.match(/<(?:div|span)\b[^>]*\bonclick\s*=/gi) ?? []).length;
  if (nonSemanticClicks > 0) {
    findings.push(
      createFinding({
        code: 'NON_SEMANTIC_INTERACTIVE_ELEMENTS',
        category: 'on-page',
        severity: 'medium',
        evidence: 'best-practice',
        message: `Found ${nonSemanticClicks} <div/span onclick> element(s) instead of semantic <button>/<a href>.`,
        fix: 'Use native <button> for actions and <a href> for navigation.',
      }),
    );
  }

  const mainCount = (rawHtml.match(/<main\b/gi) ?? []).length;
  if (mainCount !== 1) {
    findings.push(
      createFinding({
        code: 'SEMANTIC_LANDMARKS_MISSING',
        category: 'on-page',
        severity: 'low',
        evidence: 'best-practice',
        message: mainCount === 0 ? 'Page is missing a <main> landmark.' : `Page has ${mainCount} <main> landmarks (expected 1).`,
        fix: 'Wrap primary page content in a single <main> landmark.',
      }),
    );
  }

  const genericImgNames = doc.images.filter((img) => GENERIC_IMG_NAME.test(img.src));
  if (genericImgNames.length > 0) {
    findings.push(
      createFinding({
        code: 'IMG_GENERIC_FILENAME',
        category: 'on-page',
        severity: 'low',
        evidence: 'best-practice',
        message: `${genericImgNames.length} image(s) use generic filenames (e.g. "${genericImgNames[0]!.src}").`,
        fix: 'Rename image files with descriptive lowercase hyphenated keywords.',
      }),
    );
  }

  const stuffedAlts = doc.images.filter((img) => (img.alt ?? '').length > 125);
  if (stuffedAlts.length > 0) {
    findings.push(
      createFinding({
        code: 'IMG_ALT_KEYWORD_STUFFING',
        category: 'on-page',
        severity: 'low',
        evidence: 'best-practice',
        message: `${stuffedAlts.length} image alt attribute(s) exceed 125 characters.`,
        fix: 'Keep image alt descriptions concise (< 125 chars) and natural.',
      }),
    );
  }

  const genericAnchorCount = [...rawHtml.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].filter((m) =>
    GENERIC_ANCHORS.has((m[1] ?? '').replace(/<[^>]+>/g, '').trim().toLowerCase()),
  ).length;
  if (genericAnchorCount > 0) {
    findings.push(
      createFinding({
        code: 'ANCHOR_TEXT_GENERIC',
        category: 'on-page',
        severity: 'low',
        evidence: 'best-practice',
        message: `Found ${genericAnchorCount} link(s) with generic anchor text ("click here", "read more", etc.).`,
        fix: 'Use descriptive anchor text that explains the destination page topic.',
      }),
    );
  }

  if (INVISIBLE_WATERMARK_PATTERN.test(doc.visibleText)) {
    findings.push(
      createFinding({
        code: 'INVISIBLE_UNICODE_WATERMARKS',
        category: 'on-page',
        severity: 'low',
        evidence: 'best-practice',
        message: 'Visible text contains invisible Unicode watermark characters (U+200B/200C/200D/2060/202F).',
        fix: 'Strip zero-width / invisible Unicode characters from copy before publishing.',
      }),
    );
  }

  // SHA-256 duplicate image detection (Build-Time)
  const hashToPaths = new Map<string, string[]>();
  const checkedPaths = new Set<string>();
  for (const img of ctx.inspectedImages) {
    if (!img.filePath || checkedPaths.has(img.filePath)) continue;
    checkedPaths.add(img.filePath);
    try {
      const buf = await readFile(img.filePath);
      const hash = createHash('sha256').update(buf).digest('hex');
      const list = hashToPaths.get(hash) ?? [];
      list.push(img.src);
      hashToPaths.set(hash, list);
    } catch {
      // Ignore unreadable file
    }
  }
  const duplicateImageGroups = [...hashToPaths.values()].filter((paths) => paths.length > 1);
  if (duplicateImageGroups.length > 0) {
    findings.push(
      createFinding({
        code: 'DUPLICATE_IMAGES_IN_BUILD',
        category: 'on-page',
        severity: 'low',
        evidence: 'best-practice',
        message: `Found ${duplicateImageGroups.length} byte-identical duplicate image group(s) (e.g. ${duplicateImageGroups[0]!.join(' == ')}).`,
        fix: 'Deduplicate identical image assets so browsers cache a single copy.',
      }),
    );
  }

  // --- C8: Deep GEO Entity Salience ---
  const entityNameMatch = doc.jsonLdScripts
    .map((raw) => raw.match(/"name"\s*:\s*"([^"]{2,60})"/))
    .find(Boolean);
  const entityName = entityNameMatch?.[1];
  if (entityName && !doc.visibleText.slice(0, 600).toLowerCase().includes(entityName.toLowerCase())) {
    findings.push(
      createFinding({
        code: 'GEO_ENTITY_SALIENCE_ALIGNMENT',
        category: 'geo',
        severity: 'low',
        evidence: 'best-practice',
        message: `Primary JSON-LD entity "${entityName}" does not appear in the opening 600 characters of visible text.`,
        fix: 'Introduce your primary entity name clearly in the H1 or opening paragraph.',
      }),
    );
  }

  // --- C9: Deep Security ---
  const hiddenSpamMatch = rawHtml.match(
    /<(?:div|ul|section)\b[^>]*style=["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^"']*["'][^>]*>([\s\S]*?)<\/(?:div|ul|section)>/gi,
  );
  if (hiddenSpamMatch) {
    const suspicious = hiddenSpamMatch.some(
      (block) => (block.match(/<a\b[^>]+href=["']https?:\/\//gi) ?? []).length >= 5,
    );
    if (suspicious) {
      findings.push(
        createFinding({
          code: 'HACKED_HIDDEN_SPAM_HEURISTIC',
          category: 'security',
          severity: 'critical',
          evidence: 'confirmed',
          message: 'Hidden DOM container (display:none/visibility:hidden) contains >= 5 external links (possible cloaking/hacked spam).',
          fix: 'Inspect hidden DOM blocks immediately and remove any injected spam links.',
        }),
      );
    }
  }

  if (ctx.mode === 'live' && ctx.contentEncoding && ctx.varyHeader !== undefined) {
    const varyLower = ctx.varyHeader.toLowerCase();
    if (!varyLower.includes('accept-encoding')) {
      findings.push(
        createFinding({
          code: 'VARY_HEADER_MISUSE',
          category: 'security',
          severity: 'low',
          evidence: 'best-practice',
          message: 'Compressed response is missing "Vary: Accept-Encoding".',
          fix: 'Send "Vary: Accept-Encoding" so proxy caches do not serve compressed bytes to incompatible clients.',
        }),
      );
    }
  }

  // --- C11: Analytics & Consent Mode v2 (Advisory, 0 penalty) ---
  const hasGa4 = /googletagmanager\.com\/gtag\/js|gtag\(\s*['"]config['"]\s*,\s*['"]G-/i.test(rawHtml);
  const hasGtm = /googletagmanager\.com\/gtm\.js/i.test(rawHtml);
  const hasCookieless = /plausible\.io|umami\.is|static\.cloudflareinsights\.com/i.test(rawHtml);
  const hasConsentV2 = /ad_storage|analytics_storage|ad_user_data|ad_personalization/i.test(rawHtml);

  const detectedAnalytics = [
    hasGa4 ? 'GA4' : undefined,
    hasGtm ? 'GTM' : undefined,
    hasCookieless ? 'Cookieless Analytics' : undefined,
  ].filter((x): x is string => Boolean(x));

  if (detectedAnalytics.length > 0) {
    findings.push(
      createFinding({
        code: 'ANALYTICS_STACK_STATUS',
        category: 'geo',
        severity: 'info',
        evidence: 'confirmed',
        message: `Detected analytics stack: ${detectedAnalytics.join(', ')}.`,
        fix: 'Ensure GA4 includes a custom "AI Search" channel group to track ChatGPT/Perplexity/Claude referrals.',
      }),
    );
    if ((hasGa4 || hasGtm) && !hasConsentV2) {
      findings.push(
        createFinding({
          code: 'CONSENT_MODE_V2_MISSING_WITH_GA4',
          category: 'geo',
          severity: 'info',
          evidence: 'best-practice',
          message: 'GA4/GTM detected without Google Consent Mode v2 signals (ad_storage / analytics_storage / ad_user_data / ad_personalization).',
          fix: 'Configure Consent Mode v2 for GDPR/KVKK compliance and modeled conversion recovery.',
        }),
      );
    }
  }

  return findings;
}

function tokenizeWords(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 3),
  );
}
