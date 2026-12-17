import { validateJsonLd } from '../../metadata/json-ld.js';
import type { TypedJsonLd } from '../../metadata/types.js';
import type { ParsedHtmlDocument } from '../html-parser.js';
import { getMetaContent } from '../html-parser.js';
import { createFinding } from '../scoring.js';
import type { AuditFinding } from '../types.js';

const DEPRECATED_SCHEMA_TYPES = new Set([
  'HowTo',
  'SpecialAnnouncement',
  'CourseInfo',
  'EstimatedSalary',
  'LearningVideo',
  'ClaimReview',
  'VehicleListing',
  'PracticeProblem',
]);

const VALIDATED_NGX_TYPES = new Set([
  'WebSite',
  'Organization',
  'BreadcrumbList',
  'Article',
  'BlogPosting',
  'NewsArticle',
  'Product',
  'SoftwareApplication',
  'WebApplication',
  'MobileApplication',
]);

export function runMetaAndSchemaChecks(
  doc: ParsedHtmlDocument,
  duplicateTitles: readonly string[] = [],
): AuditFinding[] {
  const findings: AuditFinding[] = [];

  // --- C3: Metadata, Social & SERP ---
  if (!doc.title) {
    findings.push(
      createFinding({
        code: 'TITLE_MISSING',
        category: 'metadata',
        severity: 'critical',
        evidence: 'confirmed',
        message: 'Page is missing a <title> tag.',
        fix: 'Set metadata.title in seo.config.ts and connect provideNgxSeo().',
        fixableByNgxSeoKit: true,
      }),
    );
  } else if (doc.title.length < 25 || doc.title.length > 65) {
    findings.push(
      createFinding({
        code: 'TITLE_LENGTH',
        category: 'metadata',
        severity: 'low',
        evidence: 'best-practice',
        message: `<title> length is ${doc.title.length} chars (ideal band: 30–60 chars to avoid SERP truncation/rewrites).`,
        fix: 'Tighten or expand <title> to ~50–60 characters with the primary topic front-loaded.',
        fixableByNgxSeoKit: true,
      }),
    );
  }

  if (duplicateTitles.length > 0) {
    findings.push(
      createFinding({
        code: 'DUPLICATE_TITLE_ACROSS_PAGES',
        category: 'metadata',
        severity: 'high',
        evidence: 'confirmed',
        message: `Duplicate <title> detected across multiple pages: "${duplicateTitles[0]}".`,
        fix: 'Assign unique route-level titles via Angular route data.seo.title.',
        fixableByNgxSeoKit: true,
      }),
    );
  }

  const description = getMetaContent(doc, 'description', 'name');
  if (!description) {
    findings.push(
      createFinding({
        code: 'DESCRIPTION_MISSING',
        category: 'metadata',
        severity: 'high',
        evidence: 'best-practice',
        message: 'Missing <meta name="description"> tag.',
        fix: 'Add metadata.description in seo.config.ts (140–160 characters).',
        fixableByNgxSeoKit: true,
      }),
    );
  } else if (description.length < 70 || description.length > 165) {
    findings.push(
      createFinding({
        code: 'DESCRIPTION_LENGTH',
        category: 'metadata',
        severity: 'low',
        evidence: 'best-practice',
        message: `<meta name="description"> is ${description.length} chars (ideal: 110–160 chars).`,
        fix: 'Adjust description to 140–160 characters summarizing the page value clearly.',
        fixableByNgxSeoKit: true,
      }),
    );
  }

  const ogTitle = getMetaContent(doc, 'og:title', 'property');
  const ogDescription = getMetaContent(doc, 'og:description', 'property');
  const ogUrl = getMetaContent(doc, 'og:url', 'property');
  const ogType = getMetaContent(doc, 'og:type', 'property');
  const missingOg = [
    !ogTitle ? 'og:title' : undefined,
    !ogDescription ? 'og:description' : undefined,
    !ogUrl ? 'og:url' : undefined,
    !ogType ? 'og:type' : undefined,
  ].filter((x): x is string => Boolean(x));

  if (missingOg.length > 0) {
    findings.push(
      createFinding({
        code: 'OG_CORE_MISSING',
        category: 'metadata',
        severity: 'medium',
        evidence: 'best-practice',
        message: `Missing core Open Graph tag(s): ${missingOg.join(', ')}.`,
        fix: 'Enable provideNgxSeo(seoConfig) to emit og:title, og:description, og:url, and og:type automatically.',
        fixableByNgxSeoKit: true,
      }),
    );
  }

  const ogImage = getMetaContent(doc, 'og:image', 'property');
  if (!ogImage) {
    findings.push(
      createFinding({
        code: 'OG_CORE_MISSING',
        category: 'metadata',
        severity: 'medium',
        evidence: 'best-practice',
        message: 'Missing og:image social preview image.',
        fix: 'Set metadata.image to an absolute https:// 1200x630 PNG/JPG/WebP image URL.',
        fixableByNgxSeoKit: true,
      }),
    );
  } else if (!ogImage.startsWith('https://')) {
    findings.push(
      createFinding({
        code: 'OG_IMAGE_RELATIVE',
        category: 'metadata',
        severity: 'high',
        evidence: 'confirmed',
        message: `og:image ("${ogImage}") is not an absolute https:// URL.`,
        fix: 'Use a full https:// URL for metadata.image so social crawlers can fetch the preview.',
        fixableByNgxSeoKit: true,
      }),
    );
  } else if (/\.avif(\?|$)/i.test(ogImage)) {
    findings.push(
      createFinding({
        code: 'OG_IMAGE_UNSUPPORTED_OR_OVERSIZED',
        category: 'metadata',
        severity: 'medium',
        evidence: 'best-practice',
        message: `og:image ("${ogImage}") uses AVIF, which is unsupported by many social/chat scrapers.`,
        fix: 'Serve og:image as 1200x630 WebP, PNG, or JPEG (< 300 KB).',
      }),
    );
  }

  if (!getMetaContent(doc, 'og:locale', 'property')) {
    findings.push(
      createFinding({
        code: 'OG_LOCALE_MISSING',
        category: 'metadata',
        severity: 'low',
        evidence: 'best-practice',
        message: 'Missing <meta property="og:locale"> tag.',
        fix: 'Set metadata.locale (e.g. "en_US" or "tr_TR") in seo.config.ts.',
        fixableByNgxSeoKit: true,
      }),
    );
  }

  if (!getMetaContent(doc, 'twitter:card', 'name')) {
    findings.push(
      createFinding({
        code: 'TWITTER_CARD_MISSING',
        category: 'metadata',
        severity: 'low',
        evidence: 'best-practice',
        message: 'Missing <meta name="twitter:card"> tag.',
        fix: 'Set metadata.twitterCard (e.g. "summary_large_image") via provideNgxSeo().',
        fixableByNgxSeoKit: true,
      }),
    );
  }

  const twitterImage = getMetaContent(doc, 'twitter:image', 'name');
  if (twitterImage && !twitterImage.startsWith('https://')) {
    findings.push(
      createFinding({
        code: 'TWITTER_IMAGE_MISSING_OR_RELATIVE',
        category: 'metadata',
        severity: 'low',
        evidence: 'best-practice',
        message: `twitter:image ("${twitterImage}") is relative instead of an absolute https:// URL.`,
        fix: 'Use an absolute https:// URL for twitter:image.',
        fixableByNgxSeoKit: true,
      }),
    );
  }

  if (!doc.lang) {
    findings.push(
      createFinding({
        code: 'HTML_LANG_MISSING',
        category: 'metadata',
        severity: 'medium',
        evidence: 'best-practice',
        message: 'Missing lang attribute on <html> element.',
        fix: 'Add <html lang="en"> (or your primary ISO language code) in index.html.',
      }),
    );
  }

  if (!getMetaContent(doc, 'viewport', 'name')) {
    findings.push(
      createFinding({
        code: 'VIEWPORT_MISSING',
        category: 'metadata',
        severity: 'high',
        evidence: 'confirmed',
        message: 'Missing <meta name="viewport"> tag.',
        fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> to <head>.',
      }),
    );
  }

  const hasFavicon = doc.links.some((link) => link.rel.split(/\s+/).includes('icon'));
  if (!hasFavicon) {
    findings.push(
      createFinding({
        code: 'FAVICON_MISSING',
        category: 'metadata',
        severity: 'low',
        evidence: 'best-practice',
        message: 'No <link rel="icon"> favicon declaration found in <head>.',
        fix: 'Add a 48x48+ PNG or SVG <link rel="icon"> in index.html.',
      }),
    );
  }

  // --- C4: Structured Data (JSON-LD) ---
  if (doc.jsonLdScripts.length === 0) {
    findings.push(
      createFinding({
        code: 'JSONLD_MISSING',
        category: 'structured-data',
        severity: 'medium',
        evidence: 'best-practice',
        message: 'No <script type="application/ld+json"> structured data block found.',
        fix: 'Add typed JSON-LD (WebSite, Organization, SoftwareApplication, Article, or Product) via ngx-seo-kit.',
        fixableByNgxSeoKit: true,
      }),
    );
    return findings;
  }

  const seenTypes = new Map<string, number>();
  let hasSameAs = false;

  doc.jsonLdScripts.forEach((raw, index) => {
    if (/<\/script>/i.test(raw)) {
      findings.push(
        createFinding({
          code: 'JSONLD_UNESCAPED_SCRIPT_TAG',
          category: 'structured-data',
          severity: 'critical',
          evidence: 'confirmed',
          message: `JSON-LD block #${index + 1} contains an unescaped </script> sequence.`,
          fix: 'Escape "<" as "\\u003c" or serialize JSON-LD through ngx-seo-kit.',
          fixableByNgxSeoKit: true,
        }),
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      findings.push(
        createFinding({
          code: 'JSONLD_PARSE_ERROR',
          category: 'structured-data',
          severity: 'critical',
          evidence: 'confirmed',
          message: `JSON-LD block #${index + 1} failed JSON.parse: ${error instanceof Error ? error.message : String(error)}`,
          fix: 'Fix invalid JSON syntax or generate JSON-LD via ngx-seo-kit helpers.',
          fixableByNgxSeoKit: true,
        }),
      );
      return;
    }

    const rootRecord = isRecord(parsed) ? parsed : undefined;
    const hasRootContext = Boolean(rootRecord && typeof rootRecord['@context'] === 'string');
    const nodes = extractJsonLdNodes(parsed);

    if (!hasRootContext && nodes.some((node) => typeof node['@context'] !== 'string')) {
      findings.push(
        createFinding({
          code: 'JSONLD_INVALID_FIELDS',
          category: 'structured-data',
          severity: 'high',
          evidence: 'confirmed',
          message: `JSON-LD block #${index + 1} is missing "@context": "https://schema.org".`,
          fix: 'Include "@context": "https://schema.org" on the root JSON-LD document.',
          fixableByNgxSeoKit: true,
        }),
      );
    }

    for (const node of nodes) {
      const type = typeof node['@type'] === 'string' ? node['@type'] : undefined;
      if (!type) {
        findings.push(
          createFinding({
            code: 'JSONLD_INVALID_FIELDS',
            category: 'structured-data',
            severity: 'high',
            evidence: 'confirmed',
            message: `JSON-LD entity in block #${index + 1} is missing "@type".`,
            fix: 'Ensure every Schema.org entity declares a valid "@type".',
            fixableByNgxSeoKit: true,
          }),
        );
        continue;
      }

      seenTypes.set(type, (seenTypes.get(type) ?? 0) + 1);
      if (Array.isArray(node.sameAs) ? node.sameAs.length > 0 : typeof node.sameAs === 'string') {
        hasSameAs = true;
      }

      if (type === 'FAQPage') {
        findings.push(
          createFinding({
            code: 'JSONLD_FAQPAGE_INFO',
            category: 'structured-data',
            severity: 'info',
            evidence: 'confirmed',
            message: 'FAQPage schema detected (Google retired FAQ rich results in May 2026; kept as informational only).',
            fix: 'No removal required if useful for other consumers, but do not expect Google FAQ rich results.',
          }),
        );
      }

      if (DEPRECATED_SCHEMA_TYPES.has(type)) {
        findings.push(
          createFinding({
            code: 'JSONLD_DEPRECATED_TYPE',
            category: 'structured-data',
            severity: 'medium',
            evidence: 'confirmed',
            message: `JSON-LD uses retired/deprecated Schema.org rich-result type "${type}".`,
            fix: 'Replace deprecated schema types with active 2026 equivalents (e.g. Article, Product, SoftwareApplication).',
          }),
        );
      }

      if (VALIDATED_NGX_TYPES.has(type)) {
        try {
          validateJsonLd(node as unknown as TypedJsonLd, `jsonLd[${index}]`);
        } catch (error) {
          findings.push(
            createFinding({
              code: 'JSONLD_INVALID_FIELDS',
              category: 'structured-data',
              severity: 'high',
              evidence: 'confirmed',
              message: error instanceof Error ? error.message : String(error),
              fix: 'Fix invalid JSON-LD property values using ngx-seo-kit typed helpers.',
              fixableByNgxSeoKit: true,
            }),
          );
        }
      }
    }
  });

  for (const [type, count] of seenTypes.entries()) {
    if (count > 1 && type !== 'ListItem' && type !== 'Offer') {
      findings.push(
        createFinding({
          code: 'JSONLD_DUPLICATE_CONFLICTING_BLOCKS',
          category: 'structured-data',
          severity: 'high',
          evidence: 'confirmed',
          message: `Found ${count} JSON-LD entities with the same @type "${type}" on one page.`,
          fix: 'Remove duplicate static <script type="application/ld+json"> blocks when managing JSON-LD with provideNgxSeo().',
          fixableByNgxSeoKit: true,
        }),
      );
    }
  }

  if (!hasSameAs) {
    findings.push(
      createFinding({
        code: 'JSONLD_ENTITY_SAMEAS_MISSING',
        category: 'structured-data',
        severity: 'low',
        evidence: 'best-practice',
        message: 'Structured data does not include a "sameAs" entity link (e.g. GitHub, LinkedIn, official profile).',
        fix: 'Add sameAs URLs to connect your site entity with authoritative off-site profiles.',
      }),
    );
  }

  return findings;
}

function extractJsonLdNodes(parsed: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(parsed)) {
    return parsed.flatMap((entry) => extractJsonLdNodes(entry));
  }
  if (!isRecord(parsed)) return [];
  if (Array.isArray(parsed['@graph'])) {
    return parsed['@graph'].filter(isRecord);
  }
  return [parsed];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
