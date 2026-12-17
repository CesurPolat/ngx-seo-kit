import type { ParsedHtmlDocument } from '../html-parser.js';
import { createFinding } from '../scoring.js';
import type { AuditFinding, AuditMode, InspectedImage } from '../types.js';

export interface RenderPerfContext {
  mode: AuditMode;
  doc: ParsedHtmlDocument;
  inspectedImages: readonly InspectedImage[];
  initialJsBytes?: number;
  initialJsGzipBytes?: number;
  ttfbMs?: number;
  contentEncoding?: string;
  cacheControl?: string;
}

export function runRenderAndPerfChecks(ctx: RenderPerfContext): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const { doc } = ctx;

  // --- C5: SSR, Rendering & DOM Health ---
  if (doc.hasEmptyAppRoot || doc.wordCount < 50) {
    findings.push(
      createFinding({
        code: 'CSR_EMPTY_SHELL',
        category: 'rendering',
        severity: 'critical',
        evidence: 'confirmed',
        message: doc.hasEmptyAppRoot
          ? 'Raw HTML contains an empty <app-root></app-root> shell (SSR/prerender is not active).'
          : `Raw HTML contains only ${doc.wordCount} visible words (< 50), indicating missing SSR/prerendered content.`,
        fix: 'Enable @angular/ssr prerendering or SSR so primary content renders in raw HTML for search and AI crawlers.',
      }),
    );
  }

  const hasH1 = doc.headings.some((h) => h.level === 1);
  const hasCanonical = doc.links.some((l) => l.rel.split(/\s+/).includes('canonical'));
  if (!hasH1 || !hasCanonical || doc.jsonLdScripts.length === 0) {
    const missing = [
      !hasH1 ? '<h1>' : undefined,
      !hasCanonical ? 'canonical' : undefined,
      doc.jsonLdScripts.length === 0 ? 'JSON-LD' : undefined,
    ].filter((x): x is string => Boolean(x));
    findings.push(
      createFinding({
        code: 'SSR_CRITICAL_META_IN_HTML',
        category: 'rendering',
        severity: 'high',
        evidence: 'confirmed',
        message: `Initial HTML is missing critical SSR SEO elements: ${missing.join(', ')}.`,
        fix: 'Render <h1>, <link rel="canonical">, and JSON-LD in initial server/prerendered HTML.',
        fixableByNgxSeoKit: true,
      }),
    );
  }

  if (doc.inlineBase64Bytes > 50 * 1024) {
    findings.push(
      createFinding({
        code: 'INLINE_BASE64_BLOAT',
        category: 'rendering',
        severity: 'medium',
        evidence: 'best-practice',
        message: `Inline data:image base64 payloads total ${formatKb(doc.inlineBase64Bytes)} (> 50 KB).`,
        fix: 'Serve images as external WebP/AVIF files instead of base64 data URIs.',
      }),
    );
  }

  const inlineStateBytes = doc.scripts
    .filter((s) => !s.src && s.type === 'application/json')
    .reduce((sum, s) => sum + Buffer.byteLength(s.content, 'utf8'), 0);
  if (doc.inlineStyleBytes + inlineStateBytes > 100 * 1024) {
    findings.push(
      createFinding({
        code: 'INLINE_STATE_OR_CSS_BLOAT',
        category: 'rendering',
        severity: 'medium',
        evidence: 'confirmed',
        message: `Inline <style> + hydration state totals ${formatKb(doc.inlineStyleBytes + inlineStateBytes)} (> 100 KB).`,
        fix: 'Trim unused inline styles and hydration payloads so body content stays near the top of the HTML.',
      }),
    );
  }

  if (doc.domNodeCount > 1500) {
    findings.push(
      createFinding({
        code: 'DOM_NODE_COUNT_EXCESSIVE',
        category: 'rendering',
        severity: 'medium',
        evidence: 'best-practice',
        message: `HTML contains ~${doc.domNodeCount} DOM elements (> 1,500 threshold), which can degrade INP.`,
        fix: 'Simplify nested markup or virtualize long lists to keep DOM size under 1,500 nodes.',
      }),
    );
  }

  const thirdPartyScripts = doc.scripts.filter(
    (s) => s.src && /^https?:\/\//i.test(s.src),
  );
  if (thirdPartyScripts.length > 5) {
    findings.push(
      createFinding({
        code: 'THIRD_PARTY_SCRIPT_HEAVY',
        category: 'rendering',
        severity: 'medium',
        evidence: 'best-practice',
        message: `Found ${thirdPartyScripts.length} external third-party <script> tags (> 5).`,
        fix: 'Audit and remove non-essential third-party scripts or defer them to protect INP.',
      }),
    );
  }

  // --- C6: Performance, Media & Edge Caching ---
  const oversizedImages: string[] = [];
  const ratioMismatches: string[] = [];
  const heavyImages: string[] = [];
  const criticalHeavyImages: string[] = [];
  const legacyImages: string[] = [];
  const animatedGifs: string[] = [];

  for (const img of ctx.inspectedImages) {
    if (img.naturalWidth && img.naturalHeight && img.htmlWidth && img.htmlHeight) {
      const widthRatio = img.naturalWidth / img.htmlWidth;
      const heightRatio = img.naturalHeight / img.htmlHeight;
      if (widthRatio > 2.05 || heightRatio > 2.05) {
        oversizedImages.push(
          `${img.src} (${img.naturalWidth}x${img.naturalHeight} vs HTML ${img.htmlWidth}x${img.htmlHeight})`,
        );
      }
      const naturalAspect = img.naturalWidth / img.naturalHeight;
      const htmlAspect = img.htmlWidth / img.htmlHeight;
      if (Math.abs(naturalAspect - htmlAspect) / naturalAspect > 0.1) {
        ratioMismatches.push(
          `${img.src} (${img.naturalWidth}x${img.naturalHeight} vs ${img.htmlWidth}x${img.htmlHeight})`,
        );
      }
    }

    const isHero = img.fetchpriority === 'high';
    if (img.bytes > 500 * 1024) {
      criticalHeavyImages.push(`${img.src} (${formatKb(img.bytes)})`);
    } else if ((isHero && img.bytes > 150 * 1024) || img.bytes > 250 * 1024) {
      heavyImages.push(`${img.src} (${formatKb(img.bytes)})`);
    }

    if ((img.format === 'png' || img.format === 'jpeg') && img.bytes > 50 * 1024) {
      legacyImages.push(`${img.src} (${img.format.toUpperCase()}, ${formatKb(img.bytes)})`);
    }
    if (img.format === 'gif' && img.bytes > 100 * 1024) {
      animatedGifs.push(`${img.src} (${formatKb(img.bytes)})`);
    }
  }

  if (oversizedImages.length > 0) {
    findings.push(
      createFinding({
        code: 'IMG_OVERSIZED_DIMENSIONS',
        category: 'performance',
        severity: 'medium',
        evidence: 'best-practice',
        message: `${oversizedImages.length} image(s) have natural pixel dimensions >2x their HTML width/height (e.g. ${oversizedImages[0]}).`,
        fix: 'Resize images closer to rendered dimensions (1x–2x max) or provide responsive srcset candidates.',
      }),
    );
  }

  if (ratioMismatches.length > 0) {
    findings.push(
      createFinding({
        code: 'IMG_ASPECT_RATIO_MISMATCH',
        category: 'performance',
        severity: 'low',
        evidence: 'best-practice',
        message: `${ratioMismatches.length} image(s) have >10% aspect-ratio mismatch between natural pixels and HTML width/height (e.g. ${ratioMismatches[0]}).`,
        fix: 'Match HTML width/height attributes to each image natural aspect ratio to prevent distortion/CLS.',
      }),
    );
  }

  if (criticalHeavyImages.length > 0) {
    findings.push(
      createFinding({
        code: 'IMG_FILE_TOO_LARGE',
        category: 'performance',
        severity: 'high',
        evidence: 'best-practice',
        message: `${criticalHeavyImages.length} image(s) exceed 500 KB: ${criticalHeavyImages.slice(0, 3).join(', ')}.`,
        fix: 'Compress and convert oversized images to WebP/AVIF (< 150 KB for hero, < 250 KB general).',
      }),
    );
  } else if (heavyImages.length > 0) {
    findings.push(
      createFinding({
        code: 'IMG_FILE_TOO_LARGE',
        category: 'performance',
        severity: 'medium',
        evidence: 'best-practice',
        message: `${heavyImages.length} image(s) exceed recommended KB budget: ${heavyImages.slice(0, 3).join(', ')}.`,
        fix: 'Optimize heavy images to WebP/AVIF under 150 KB (hero) / 250 KB (content).',
      }),
    );
  }

  if (legacyImages.length > 0) {
    findings.push(
      createFinding({
        code: 'IMG_LEGACY_FORMAT',
        category: 'performance',
        severity: 'low',
        evidence: 'best-practice',
        message: `${legacyImages.length} large PNG/JPEG image(s) could be converted to WebP/AVIF (e.g. ${legacyImages[0]}).`,
        fix: 'Convert >50 KB PNG/JPEG images to WebP or AVIF using Sharp/Squoosh.',
      }),
    );
  }

  if (animatedGifs.length > 0) {
    findings.push(
      createFinding({
        code: 'MEDIA_ANIMATED_GIF_USED',
        category: 'performance',
        severity: 'medium',
        evidence: 'best-practice',
        message: `Large GIF asset(s) detected: ${animatedGifs.join(', ')}.`,
        fix: 'Replace large animated GIFs with muted looping MP4/WebM <video> for 85–95% bandwidth savings.',
      }),
    );
  }

  const missingDims = doc.images.filter((img) => !img.width || !img.height);
  if (missingDims.length > 0) {
    findings.push(
      createFinding({
        code: 'IMG_MISSING_DIMENSIONS',
        category: 'performance',
        severity: 'medium',
        evidence: 'confirmed',
        message: `${missingDims.length} of ${doc.images.length} <img> element(s) are missing explicit width/height attributes.`,
        fix: 'Add explicit width and height attributes (or Angular NgOptimizedImage) to prevent CLS.',
      }),
    );
  }

  if (doc.mediaWithoutDimensions > 0) {
    findings.push(
      createFinding({
        code: 'MEDIA_IFRAME_VIDEO_MISSING_DIMENSIONS',
        category: 'performance',
        severity: 'medium',
        evidence: 'confirmed',
        message: `${doc.mediaWithoutDimensions} <video>/<iframe> element(s) lack explicit width/height.`,
        fix: 'Set width and height attributes on all video and iframe embeds to reserve layout space.',
      }),
    );
  }

  const lazyHero = doc.images.find(
    (img, index) => (index === 0 || img.fetchpriority === 'high') && img.loading === 'lazy',
  );
  if (lazyHero) {
    findings.push(
      createFinding({
        code: 'LCP_IMG_LAZY_LOADED',
        category: 'performance',
        severity: 'high',
        evidence: 'confirmed',
        message: `Hero/priority image "${lazyHero.src}" has loading="lazy", which delays LCP.`,
        fix: 'Remove loading="lazy" and use fetchpriority="high" (or NgOptimizedImage priority) on LCP images.',
      }),
    );
  }

  const hasImagePreloadOrPriority =
    doc.images.some((img) => img.fetchpriority === 'high') ||
    doc.links.some((link) => link.rel === 'preload' && link.as === 'image');
  if (doc.images.length > 0 && !hasImagePreloadOrPriority) {
    findings.push(
      createFinding({
        code: 'LCP_PRELOAD_MISSING',
        category: 'performance',
        severity: 'low',
        evidence: 'best-practice',
        message: 'No hero image uses fetchpriority="high" or <link rel="preload" as="image">.',
        fix: 'Mark the primary above-the-fold image with priority / fetchpriority="high" to speed up LCP.',
      }),
    );
  }

  const preloadCount = doc.links.filter((link) => link.rel === 'preload').length;
  if (preloadCount > 3) {
    findings.push(
      createFinding({
        code: 'PRELOAD_OVERUSE',
        category: 'performance',
        severity: 'low',
        evidence: 'confirmed',
        message: `Page declares ${preloadCount} <link rel="preload"> hints (> 3 can split critical bandwidth).`,
        fix: 'Limit preload hints to the 1–3 most critical LCP/font resources.',
      }),
    );
  }

  const blockingHeadScripts = doc.scripts.filter(
    (s) => s.inHead && s.src && !s.defer && !s.async && s.type !== 'module',
  );
  if (blockingHeadScripts.length > 0) {
    findings.push(
      createFinding({
        code: 'RENDER_BLOCKING_SCRIPT',
        category: 'performance',
        severity: 'medium',
        evidence: 'confirmed',
        message: `${blockingHeadScripts.length} render-blocking <script src> tag(s) in <head> lack defer/async/type="module".`,
        fix: 'Add defer, async, or type="module" to non-critical head scripts.',
      }),
    );
  }

  if (ctx.initialJsGzipBytes !== undefined) {
    if (ctx.initialJsGzipBytes > 400 * 1024) {
      findings.push(
        createFinding({
          code: 'JS_BUNDLE_BUDGET',
          category: 'performance',
          severity: 'high',
          evidence: 'best-practice',
          message: `Initial JS transfer size is ${formatKb(ctx.initialJsGzipBytes)} gzip (${formatKb(ctx.initialJsBytes ?? 0)} raw), exceeding 400 KB budget.`,
          fix: 'Lazy-load non-critical routes/components and trim heavy dependencies.',
        }),
      );
    } else if (ctx.initialJsGzipBytes > 200 * 1024) {
      findings.push(
        createFinding({
          code: 'JS_BUNDLE_BUDGET',
          category: 'performance',
          severity: 'medium',
          evidence: 'best-practice',
          message: `Initial JS transfer size is ${formatKb(ctx.initialJsGzipBytes)} gzip (${formatKb(ctx.initialJsBytes ?? 0)} raw), above 200 KB target.`,
          fix: 'Consider deferring below-the-fold interactive chunks with @defer or lazy routes.',
        }),
      );
    }
  }

  if (ctx.mode === 'live') {
    if (ctx.ttfbMs !== undefined) {
      if (ctx.ttfbMs > 1200) {
        findings.push(
          createFinding({
            code: 'LIVE_TTFB_SLOW',
            category: 'performance',
            severity: 'high',
            evidence: 'confirmed',
            message: `Live TTFB measured ${Math.round(ctx.ttfbMs)} ms (> 1,200 ms).`,
            fix: 'Enable CDN edge caching or optimize server response time (< 600 ms target).',
          }),
        );
      } else if (ctx.ttfbMs > 600) {
        findings.push(
          createFinding({
            code: 'LIVE_TTFB_SLOW',
            category: 'performance',
            severity: 'medium',
            evidence: 'confirmed',
            message: `Live TTFB measured ${Math.round(ctx.ttfbMs)} ms (> 600 ms baseline).`,
            fix: 'Improve origin latency or CDN HTML caching to push TTFB below 600 ms.',
          }),
        );
      }
    }

    if (ctx.contentEncoding !== undefined && !/\b(br|gzip|zstd)\b/i.test(ctx.contentEncoding)) {
      findings.push(
        createFinding({
          code: 'LIVE_COMPRESSION_MISSING',
          category: 'performance',
          severity: 'high',
          evidence: 'confirmed',
          message: 'Live HTML response did not return Brotli (br) or Gzip Content-Encoding.',
          fix: 'Enable Brotli or Gzip compression on your web server / CDN.',
        }),
      );
    }

    if (ctx.cacheControl && /\bno-store\b/i.test(ctx.cacheControl)) {
      findings.push(
        createFinding({
          code: 'LIVE_CACHE_CONTROL_WEAK',
          category: 'performance',
          severity: 'low',
          evidence: 'best-practice',
          message: `Public HTML returns "Cache-Control: ${ctx.cacheControl}" (no-store disables edge caching).`,
          fix: 'Use a short max-age / stale-while-revalidate policy for public pages.',
        }),
      );
    }
  }

  return findings;
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}
