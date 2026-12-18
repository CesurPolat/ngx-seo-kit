import { resolve } from 'node:path';
import tls from 'node:tls';
import { runCrawlAndIndexChecks } from './checks/crawl-index.js';
import { runDeepSeoChecks } from './checks/deep-seo.js';
import { runMetaAndSchemaChecks } from './checks/meta-schema.js';
import { runOnPageGeoSecurityChecks } from './checks/onpage-geo-security.js';
import { runRenderAndPerfChecks } from './checks/render-perf.js';
import {
  buildDriftSnapshot,
  compareDriftBaseline,
  DEFAULT_BASELINE_FILE,
  saveDriftBaseline,
} from './drift.js';
import { parseHtmlDocument } from './html-parser.js';
import {
  runLocalLighthouse,
  runPageSpeedInsights,
  type ExternalPerformanceResult,
} from './performance-bridge.js';
import { analyzeRobotsTxt } from './robots-analyzer.js';
import { scoreCategories, sortFindings } from './scoring.js';
import type {
  AuditCategoryId,
  AuditFinding,
  AuditOptions,
  AuditReport,
} from './types.js';

const LIVE_MEASURED_CATEGORIES = new Set<AuditCategoryId>([
  'crawlability',
  'indexability',
  'metadata',
  'structured-data',
  'rendering',
  'performance',
  'on-page',
  'geo',
  'security',
]);

export async function runLiveAudit(options: AuditOptions): Promise<AuditReport> {
  const rawUrl = options.url;
  if (!rawUrl) throw new Error('Live audit requires a target --url.');
  const targetUrl = new URL(rawUrl);
  if (targetUrl.protocol !== 'https:' && targetUrl.protocol !== 'http:') {
    throw new Error(`Unsupported protocol "${targetUrl.protocol}". Use https:// or http://.`);
  }
  const timeoutMs = options.timeoutMs ?? 12_000;
  const origin = targetUrl.origin;

  const pageResult = await fetchWithRedirects(targetUrl.toString(), timeoutMs);
  const doc = parseHtmlDocument(pageResult.body);

  const [robotsRes, sitemapRes, llmsRes, probe404Res, httpRedirectRes, tlsResult] =
    await Promise.all([
      safeFetchText(`${origin}/robots.txt`, timeoutMs),
      safeFetchText(`${origin}/sitemap.xml`, timeoutMs),
      safeFetchStatus(`${origin}/llms.txt`, timeoutMs),
      safeFetchStatus(`${origin}/__ngx-seo-404-probe-${Date.now()}`, timeoutMs),
      targetUrl.protocol === 'https:'
        ? probeHttpRedirect(`http://${targetUrl.host}${targetUrl.pathname}`, timeoutMs)
        : Promise.resolve(undefined),
      targetUrl.protocol === 'https:'
        ? checkTlsCertificate(targetUrl.hostname, Number(targetUrl.port) || 443, timeoutMs)
        : Promise.resolve<{ daysRemaining?: number; error?: string }>({}),
    ]);

  const robots = analyzeRobotsTxt(robotsRes?.status === 200 ? robotsRes.body : undefined);
  const sitemapXml = sitemapRes?.status === 200 ? sitemapRes.body : undefined;
  const hasLlmsTxt = llmsRes === 200;

  const headers = pageResult.headers;
  const securityHeaders: Record<string, string | undefined> = {
    'strict-transport-security': headers.get('strict-transport-security') ?? undefined,
    'content-security-policy': headers.get('content-security-policy') ?? undefined,
    'x-content-type-options': headers.get('x-content-type-options') ?? undefined,
    'x-frame-options': headers.get('x-frame-options') ?? undefined,
    'referrer-policy': headers.get('referrer-policy') ?? undefined,
    'permissions-policy': headers.get('permissions-policy') ?? undefined,
  };

  const linkHeader = headers.get('link') ?? '';
  const httpCanonicalMatch = linkHeader.match(/<([^>]+)>;\s*rel=["']?canonical["']?/i);
  const httpCanonicalHeader = httpCanonicalMatch?.[1];
  const contentEncoding = headers.get('content-encoding') ?? '';
  const cacheControl = headers.get('cache-control') ?? undefined;
  const xRobotsTag = headers.get('x-robots-tag') ?? undefined;
  const xPoweredBy = headers.get('x-powered-by') ?? undefined;
  const retryAfter = headers.get('retry-after') ?? undefined;
  const etag = headers.get('etag') ?? undefined;
  const lastModified = headers.get('last-modified') ?? undefined;
  const varyHeader = headers.get('vary') ?? undefined;

  let perfBridge: ExternalPerformanceResult | undefined;
  if (options.psi || options.psiKey) {
    perfBridge = await runPageSpeedInsights(targetUrl.toString(), {
      ...(options.psiKey ? { apiKey: options.psiKey } : {}),
    });
  } else if (options.lighthouse) {
    perfBridge = await runLocalLighthouse(targetUrl.toString(), 'lighthouse');
  } else if (options.unlighthouse) {
    perfBridge = await runLocalLighthouse(targetUrl.toString(), 'unlighthouse');
  }

  const deepFindings = await runDeepSeoChecks({
    mode: 'live',
    rawHtml: pageResult.body,
    doc,
    inspectedImages: [],
    ...(sitemapXml !== undefined ? { sitemapXml } : {}),
    ...(etag ? { etag } : {}),
    ...(lastModified ? { lastModified } : {}),
    ...(varyHeader !== undefined ? { varyHeader } : {}),
    ...(contentEncoding ? { contentEncoding } : {}),
  });

  const findings: AuditFinding[] = sortFindings([
    ...runCrawlAndIndexChecks({
      mode: 'live',
      target: targetUrl.toString(),
      doc,
      robots,
      ...(sitemapXml !== undefined ? { sitemapXml } : {}),
      ...(probe404Res !== undefined ? { soft404Status: probe404Res } : {}),
      ...(httpCanonicalHeader ? { httpCanonicalHeader } : {}),
      redirectHops: pageResult.redirectHops,
      ...(pageResult.firstRedirectStatus ? { redirectStatus: pageResult.firstRedirectStatus } : {}),
    }),
    ...runMetaAndSchemaChecks(doc),
    ...runRenderAndPerfChecks({
      mode: 'live',
      doc,
      inspectedImages: [],
      ttfbMs: pageResult.ttfbMs,
      contentEncoding,
      ...(cacheControl ? { cacheControl } : {}),
    }),
    ...runOnPageGeoSecurityChecks({
      mode: 'live',
      doc,
      robots,
      hasLlmsTxt,
      ...(httpRedirectRes ? { httpToHttpsRedirect: httpRedirectRes } : {}),
      securityHeaders,
      ...(xRobotsTag ? { xRobotsTag } : {}),
      ...(xPoweredBy ? { xPoweredBy } : {}),
      liveStatus: pageResult.status,
      ...(retryAfter ? { retryAfter } : {}),
      ...(tlsResult.daysRemaining !== undefined ? { tlsDaysRemaining: tlsResult.daysRemaining } : {}),
      ...(tlsResult.error ? { tlsError: tlsResult.error } : {}),
    }),
    ...deepFindings,
    ...(perfBridge?.findings ?? []),
  ]);

  const { categories, score, grade } = scoreCategories(findings, LIVE_MEASURED_CATEGORIES);
  const minScore = options.minScore ?? 70;
  const hasCritical = findings.some((f) => f.severity === 'critical');
  const hasStrictFailure = Boolean(
    options.strict && findings.some((f) => f.severity === 'critical' || f.severity === 'high'),
  );
  const passed = score >= minScore && !hasCritical && !hasStrictFailure;

  const report: AuditReport = {
    mode: 'live',
    target: targetUrl.toString(),
    passed,
    score,
    grade,
    minScore,
    pagesAudited: 1,
    categories,
    findings,
    robots,
    summary: {
      htmlBytes: doc.htmlBytes,
      wordCount: doc.wordCount,
      domNodeCount: doc.domNodeCount,
      imageCount: doc.images.length,
      heaviestImages: [],
      ttfbMs: Math.round(pageResult.ttfbMs),
      ...(contentEncoding ? { contentEncoding } : {}),
    },
    cwvFieldData: perfBridge?.field ?? 'not_measured',
    ...(perfBridge?.lab ? { labPerformance: perfBridge.lab } : {}),
    ...(perfBridge?.error ? { performanceBridgeError: perfBridge.error } : {}),
  };

  const cwd = resolve(options.cwd ?? process.cwd());
  const baselineFile = resolve(cwd, options.baselinePath ?? DEFAULT_BASELINE_FILE);
  if (options.compare) {
    const snapshot = buildDriftSnapshot(report, doc);
    report.drift = await compareDriftBaseline(snapshot, baselineFile);
  }
  if (options.baseline) {
    const snapshot = buildDriftSnapshot(report, doc);
    report.baselineSavedPath = await saveDriftBaseline(snapshot, baselineFile);
  }

  return report;
}

async function fetchWithRedirects(
  url: string,
  timeoutMs: number,
): Promise<{
  status: number;
  headers: Headers;
  body: string;
  ttfbMs: number;
  redirectHops: number;
  firstRedirectStatus?: number;
}> {
  let current = url;
  let redirectHops = 0;
  let firstRedirectStatus: number | undefined;
  const start = performance.now();

  for (let hop = 0; hop < 6; hop += 1) {
    const response = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'user-agent': 'ngx-seo-kit-audit/0.3 (+https://github.com/CesurPolat/ngx-seo-kit)',
        'accept-encoding': 'gzip, br, deflate',
      },
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        const body = await response.text();
        return {
          status: response.status,
          headers: response.headers,
          body,
          ttfbMs: performance.now() - start,
          redirectHops,
          ...(firstRedirectStatus ? { firstRedirectStatus } : {}),
        };
      }
      if (firstRedirectStatus === undefined) firstRedirectStatus = response.status;
      redirectHops += 1;
      current = new URL(location, current).toString();
      continue;
    }

    const ttfbMs = performance.now() - start;
    const body = await response.text();
    return {
      status: response.status,
      headers: response.headers,
      body,
      ttfbMs,
      redirectHops,
      ...(firstRedirectStatus ? { firstRedirectStatus } : {}),
    };
  }

  throw new Error(`Too many redirects (> 5) while fetching ${url}.`);
}

async function safeFetchText(
  url: string,
  timeoutMs: number,
): Promise<{ status: number; body: string } | undefined> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const body = await res.text();
    return { status: res.status, body };
  } catch {
    return undefined;
  }
}

async function safeFetchStatus(url: string, timeoutMs: number): Promise<number | undefined> {
  try {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    return res.status;
  } catch {
    return undefined;
  }
}

async function probeHttpRedirect(
  httpUrl: string,
  timeoutMs: number,
): Promise<{ status: number; location?: string } | undefined> {
  try {
    const res = await fetch(httpUrl, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    const location = res.headers.get('location') ?? undefined;
    return { status: res.status, ...(location ? { location } : {}) };
  } catch {
    return undefined;
  }
}

function checkTlsCertificate(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<{ daysRemaining?: number; error?: string }> {
  return new Promise((resolvePromise) => {
    const socket = tls.connect(
      { host, port, servername: host, rejectUnauthorized: true },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          socket.end();
          if (cert && cert.valid_to) {
            const expiry = new Date(cert.valid_to).getTime();
            const daysRemaining = Math.floor((expiry - Date.now()) / (1000 * 60 * 60 * 24));
            resolvePromise({ daysRemaining });
            return;
          }
          resolvePromise({});
        } catch (err) {
          socket.destroy();
          resolvePromise({ error: err instanceof Error ? err.message : String(err) });
        }
      },
    );
    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      resolvePromise({ error: 'TLS handshake timed out' });
    });
    socket.on('error', (err) => {
      resolvePromise({ error: err.message });
    });
  });
}
