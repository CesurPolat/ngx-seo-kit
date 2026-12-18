import type { ParsedHtmlDocument } from '../html-parser.js';
import { getMetaContent } from '../html-parser.js';
import { createFinding } from '../scoring.js';
import type { AuditFinding, AuditMode, RobotsAnalysis } from '../types.js';

export interface OnPageGeoSecurityContext {
  mode: AuditMode;
  doc: ParsedHtmlDocument;
  robots: RobotsAnalysis;
  hasLlmsTxt: boolean;
  httpToHttpsRedirect?: { status: number; location?: string };
  securityHeaders?: Record<string, string | undefined>;
  xRobotsTag?: string;
  xPoweredBy?: string;
  liveStatus?: number;
  retryAfter?: string;
  tlsDaysRemaining?: number;
  tlsError?: string;
}

const REQUIRED_SECURITY_HEADERS = [
  'strict-transport-security',
  'content-security-policy',
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'permissions-policy',
] as const;

export function runOnPageGeoSecurityChecks(ctx: OnPageGeoSecurityContext): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const { doc, robots } = ctx;

  // --- C7: On-Page & Accessibility SEO ---
  const h1Count = doc.headings.filter((h) => h.level === 1).length;
  if (h1Count === 0) {
    findings.push(
      createFinding({
        code: 'H1_MISSING_OR_MULTIPLE',
        category: 'on-page',
        severity: 'high',
        evidence: 'best-practice',
        message: 'Page has no <h1> heading.',
        fix: 'Add one clear <h1> describing the primary topic of the page.',
      }),
    );
  } else if (h1Count > 1) {
    findings.push(
      createFinding({
        code: 'H1_MISSING_OR_MULTIPLE',
        category: 'on-page',
        severity: 'medium',
        evidence: 'best-practice',
        message: `Page has ${h1Count} <h1> headings (prefer a single primary <h1>).`,
        fix: 'Demote secondary <h1> elements to <h2> for a clean document outline.',
      }),
    );
  }

  let previousLevel = 0;
  let skippedHeading: string | undefined;
  for (const heading of doc.headings) {
    if (previousLevel > 0 && heading.level - previousLevel > 1) {
      skippedHeading = `H${previousLevel} -> H${heading.level}`;
      break;
    }
    previousLevel = heading.level;
  }
  if (skippedHeading) {
    findings.push(
      createFinding({
        code: 'HEADING_SKIP_LEVEL',
        category: 'on-page',
        severity: 'low',
        evidence: 'best-practice',
        message: `Heading hierarchy skips a level (${skippedHeading}).`,
        fix: 'Keep sequential heading levels (H1 -> H2 -> H3) without skipping.',
      }),
    );
  }

  const missingAlt = doc.images.filter((img) => !img.hasAlt);
  if (missingAlt.length > 0) {
    findings.push(
      createFinding({
        code: 'IMG_MISSING_ALT',
        category: 'on-page',
        severity: 'medium',
        evidence: 'confirmed',
        message: `${missingAlt.length} <img> element(s) are missing the alt attribute entirely.`,
        fix: 'Add descriptive alt text to content images (or alt="" for purely decorative icons).',
      }),
    );
  }

  const emptyAltCount = doc.images.filter((img) => img.hasAlt && (img.alt ?? '').trim() === '').length;
  if (doc.images.length >= 4 && emptyAltCount / doc.images.length >= 0.7) {
    findings.push(
      createFinding({
        code: 'IMG_EMPTY_ALT_RATIO',
        category: 'on-page',
        severity: 'low',
        evidence: 'best-practice',
        message: `${emptyAltCount} of ${doc.images.length} images have empty alt="" (limits Image Search & multimodal AI visibility).`,
        fix: 'Provide descriptive alt text for product, device, or content photos.',
      }),
    );
  }

  // --- C8: GEO & AI Search Readiness ---
  const blockedSearchBots = robots.searchBots.filter((bot) => !bot.allowed);
  if (blockedSearchBots.length > 0) {
    findings.push(
      createFinding({
        code: 'AI_SEARCH_BOTS_BLOCKED',
        category: 'geo',
        severity: 'high',
        evidence: 'confirmed',
        message: `Search citability crawler(s) blocked by robots.txt: ${blockedSearchBots.map((b) => b.bot).join(', ')}.`,
        fix: 'Allow Googlebot, OAI-SearchBot, Claude-SearchBot, PerplexityBot, and Applebot if you want AI search citations.',
        risk: 3,
      }),
    );
  }

  const blockedTrainingBots = robots.trainingBots.filter((bot) => !bot.allowed);
  if (blockedTrainingBots.length > 0) {
    findings.push(
      createFinding({
        code: 'AI_TRAINING_BOTS_STATUS',
        category: 'geo',
        severity: 'info',
        evidence: 'confirmed',
        message: `AI training crawler(s) blocked (${blockedTrainingBots.map((b) => b.bot).join(', ')}); search citability bots remain separate.`,
        fix: 'Informational only (0 score penalty) — keep or adjust based on your AI training licensing preference.',
      }),
    );
  }

  if (!doc.hasListsOrTablesOrFaq) {
    findings.push(
      createFinding({
        code: 'GEO_STRUCTURAL_READABILITY',
        category: 'geo',
        severity: 'low',
        evidence: 'correlation',
        message: 'Page has no lists (<ul>/<ol>), comparison tables (<table>), or FAQ (<details>) blocks.',
        fix: 'Add scannable lists, a feature comparison table, or concise Q&A blocks for passage extraction.',
      }),
    );
  }

  const hasAuthorSignal =
    Boolean(getMetaContent(doc, 'author', 'name')) ||
    doc.jsonLdScripts.some((raw) => /"author"|"publisher"|"sameAs"/i.test(raw));
  if (!hasAuthorSignal) {
    findings.push(
      createFinding({
        code: 'GEO_AUTHOR_OR_DATE_MISSING',
        category: 'geo',
        severity: 'low',
        evidence: 'correlation',
        message: 'No clear author/publisher/entity attribution signal found in metadata or JSON-LD.',
        fix: 'Add author/publisher details and sameAs links in JSON-LD and visible page footer/byline.',
      }),
    );
  }

  findings.push(
    createFinding({
      code: 'LLMSTXT_STATUS',
      category: 'geo',
      severity: 'info',
      evidence: 'confirmed',
      message: ctx.hasLlmsTxt
        ? '/llms.txt is present (informational; Google Search ignores it).'
        : '/llms.txt is not present (0 score penalty; Google Search ignores it).',
      fix: 'Optional: add /llms.txt only if you want a curated markdown map for non-Google AI tools.',
    }),
  );

  // --- C9: Transport, WAF & Security SEO ---
  const generatorMeta = getMetaContent(doc, 'generator', 'name');
  if (generatorMeta || ctx.xPoweredBy) {
    findings.push(
      createFinding({
        code: 'SERVER_STACK_EXPOSURE',
        category: 'security',
        severity: 'low',
        evidence: 'best-practice',
        message: `Server/framework version exposed (${[ctx.xPoweredBy ? `X-Powered-By: ${ctx.xPoweredBy}` : undefined, generatorMeta ? `generator: ${generatorMeta}` : undefined].filter(Boolean).join(', ')}).`,
        fix: 'Remove X-Powered-By and versioned generator headers to reduce passive CVE fingerprinting.',
      }),
    );
  }

  if (ctx.mode !== 'live') {
    return findings;
  }

  if (ctx.httpToHttpsRedirect) {
    const { status, location } = ctx.httpToHttpsRedirect;
    const isPermanentHttps =
      (status === 301 || status === 308) && Boolean(location?.toLowerCase().startsWith('https://'));
    if (!isPermanentHttps) {
      findings.push(
        createFinding({
          code: 'HTTP_NO_HTTPS_REDIRECT',
          category: 'security',
          severity: 'critical',
          evidence: 'confirmed',
          message: `HTTP request returned ${status}${location ? ` -> ${location}` : ' without redirecting to HTTPS'}.`,
          fix: 'Enable "Always Use HTTPS" (301/308 redirect from http:// to https://). Cloudflare: SSL/TLS -> Edge Certificates -> Always Use HTTPS.',
          risk: 2,
        }),
      );
    }
  }

  if (ctx.tlsError) {
    findings.push(
      createFinding({
        code: 'SSL_CERT_INVALID_OR_EXPIRING',
        category: 'security',
        severity: 'critical',
        evidence: 'confirmed',
        message: `TLS certificate check failed: ${ctx.tlsError}`,
        fix: 'Renew or fix the TLS certificate chain on your domain.',
        risk: 3,
      }),
    );
  } else if (ctx.tlsDaysRemaining !== undefined && ctx.tlsDaysRemaining < 14) {
    findings.push(
      createFinding({
        code: 'SSL_CERT_INVALID_OR_EXPIRING',
        category: 'security',
        severity: ctx.tlsDaysRemaining <= 0 ? 'critical' : 'high',
        evidence: 'confirmed',
        message: `TLS certificate expires in ${ctx.tlsDaysRemaining} day(s).`,
        fix: 'Verify automated TLS certificate renewal immediately.',
        risk: 2,
      }),
    );
  }

  if (ctx.liveStatus === 403 || ctx.liveStatus === 429) {
    findings.push(
      createFinding({
        code: 'WAF_BLOCKS_SEARCH_BOTS',
        category: 'security',
        severity: 'critical',
        evidence: 'confirmed',
        message: `Live page returned HTTP ${ctx.liveStatus} (possible WAF/bot challenge blocking crawlers).`,
        fix: 'Verify WAF rules allow verified search crawlers to fetch public pages with HTTP 200.',
        risk: 3,
      }),
    );
  }

  if (ctx.liveStatus === 503 && !ctx.retryAfter) {
    findings.push(
      createFinding({
        code: 'MAINTENANCE_503_NO_RETRY_AFTER',
        category: 'security',
        severity: 'high',
        evidence: 'confirmed',
        message: 'Live response returned HTTP 503 without a Retry-After header.',
        fix: 'Include a Retry-After header during maintenance windows so Googlebot retries cleanly.',
      }),
    );
  }

  if (ctx.xRobotsTag && /\bnoindex\b/i.test(ctx.xRobotsTag)) {
    findings.push(
      createFinding({
        code: 'X_ROBOTS_TAG_NOINDEX',
        category: 'security',
        severity: 'critical',
        evidence: 'confirmed',
        message: `HTTP header "X-Robots-Tag: ${ctx.xRobotsTag}" blocks indexing.`,
        fix: 'Remove noindex from X-Robots-Tag for indexable production pages.',
        risk: 3,
      }),
    );
  }

  if (ctx.securityHeaders) {
    const missingHeaders = REQUIRED_SECURITY_HEADERS.filter((name) => !ctx.securityHeaders?.[name]);
    if (missingHeaders.length > 0) {
      findings.push(
        createFinding({
          code: 'SECURITY_HEADERS_MISSING',
          category: 'security',
          severity: 'medium',
          evidence: 'best-practice',
          message: `Missing ${missingHeaders.length}/6 security headers: ${missingHeaders.join(', ')}.`,
          fix: 'Add HSTS, CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, and Permissions-Policy. Cloudflare: Rules -> Transform Rules -> Modify Response Header (or SSL/TLS -> Edge Certificates -> HSTS).',
        }),
      );
    }
  }

  return findings;
}
