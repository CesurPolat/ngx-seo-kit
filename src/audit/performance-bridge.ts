import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createFinding } from './scoring.js';
import type { AuditFinding } from './types.js';

const execFileAsync = promisify(execFile);

export interface LabDiagnosticItem {
  id: string;
  title: string;
  score: number;
  displayValue?: string;
}

export interface LabPerformanceMetrics {
  source: 'psi' | 'lighthouse' | 'unlighthouse';
  strategy: 'mobile' | 'desktop';
  performanceScore?: number;
  accessibilityScore?: number;
  bestPracticesScore?: number;
  seoScore?: number;
  lcpMs?: number;
  fcpMs?: number;
  speedIndexMs?: number;
  tbtMs?: number;
  cls?: number;
  diagnostics?: LabDiagnosticItem[];
}

export interface CrUxFieldMetrics {
  lcpMs?: number;
  inpMs?: number;
  cls?: number;
  overallCategory?: string;
}

export interface ExternalPerformanceResult {
  lab?: LabPerformanceMetrics;
  field?: CrUxFieldMetrics;
  findings: AuditFinding[];
  error?: string;
}

export async function runPageSpeedInsights(
  url: string,
  options: { apiKey?: string; strategy?: 'mobile' | 'desktop'; timeoutMs?: number } = {},
): Promise<ExternalPerformanceResult> {
  const strategy = options.strategy ?? 'mobile';
  const apiKey = options.apiKey ?? process.env.PAGESPEED_API_KEY;
  const endpoint = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
  endpoint.searchParams.set('url', url);
  endpoint.searchParams.set('strategy', strategy);
  endpoint.searchParams.append('category', 'performance');
  endpoint.searchParams.append('category', 'accessibility');
  endpoint.searchParams.append('category', 'best-practices');
  endpoint.searchParams.append('category', 'seo');
  if (apiKey) endpoint.searchParams.set('key', apiKey);

  try {
    const res = await fetch(endpoint.toString(), {
      signal: AbortSignal.timeout(options.timeoutMs ?? 45_000),
    });
    if (!res.ok) {
      return {
        findings: [],
        error: `PageSpeed Insights returned HTTP ${res.status}. Pass --psi-key or set PAGESPEED_API_KEY if rate-limited.`,
      };
    }
    const payload = (await res.json()) as Record<string, unknown>;
    return parsePsiPayload(payload, strategy);
  } catch (err) {
    return {
      findings: [],
      error: `PageSpeed Insights request failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export function parsePsiPayload(
  payload: Record<string, unknown>,
  strategy: 'mobile' | 'desktop' = 'mobile',
): ExternalPerformanceResult {
  const findings: AuditFinding[] = [];
  const lr = payload.lighthouseResult as Record<string, unknown> | undefined;
  const cats = (lr?.categories ?? {}) as Record<string, { score?: number }>;
  const audits = (lr?.audits ?? {}) as Record<
    string,
    {
      id?: string;
      title?: string;
      numericValue?: number;
      score?: number | null;
      scoreDisplayMode?: string;
      displayValue?: string;
    }
  >;

  const diagnostics: LabDiagnosticItem[] = Object.entries(audits)
    .filter(
      ([id, audit]) =>
        typeof audit.score === 'number' &&
        audit.score < 0.9 &&
        audit.scoreDisplayMode !== 'informative' &&
        audit.scoreDisplayMode !== 'notApplicable' &&
        audit.scoreDisplayMode !== 'manual' &&
        typeof audit.title === 'string' &&
        !id.endsWith('-paint') &&
        id !== 'speed-index' &&
        id !== 'interactive' &&
        id !== 'total-blocking-time' &&
        id !== 'cumulative-layout-shift',
    )
    .sort((a, b) => (a[1].score ?? 1) - (b[1].score ?? 1))
    .slice(0, 5)
    .map(([id, audit]) => ({
      id,
      title: audit.title!,
      score: Math.round((audit.score ?? 0) * 100),
      ...(audit.displayValue ? { displayValue: audit.displayValue } : {}),
    }));

  const toPct = (v: number | undefined): number | undefined =>
    typeof v === 'number' ? Math.round(v * 100) : undefined;

  const lab: LabPerformanceMetrics | undefined = lr
    ? {
        source: 'psi',
        strategy,
        ...(toPct(cats.performance?.score) !== undefined
          ? { performanceScore: toPct(cats.performance?.score)! }
          : {}),
        ...(toPct(cats.accessibility?.score) !== undefined
          ? { accessibilityScore: toPct(cats.accessibility?.score)! }
          : {}),
        ...(toPct(cats['best-practices']?.score) !== undefined
          ? { bestPracticesScore: toPct(cats['best-practices']?.score)! }
          : {}),
        ...(toPct(cats.seo?.score) !== undefined ? { seoScore: toPct(cats.seo?.score)! } : {}),
        ...(typeof audits['largest-contentful-paint']?.numericValue === 'number'
          ? { lcpMs: Math.round(audits['largest-contentful-paint'].numericValue) }
          : {}),
        ...(typeof audits['first-contentful-paint']?.numericValue === 'number'
          ? { fcpMs: Math.round(audits['first-contentful-paint'].numericValue) }
          : {}),
        ...(typeof audits['speed-index']?.numericValue === 'number'
          ? { speedIndexMs: Math.round(audits['speed-index'].numericValue) }
          : {}),
        ...(typeof audits['total-blocking-time']?.numericValue === 'number'
          ? { tbtMs: Math.round(audits['total-blocking-time'].numericValue) }
          : {}),
        ...(typeof audits['cumulative-layout-shift']?.numericValue === 'number'
          ? { cls: Number(audits['cumulative-layout-shift'].numericValue.toFixed(3)) }
          : {}),
        ...(diagnostics.length > 0 ? { diagnostics } : {}),
      }
    : undefined;

  const loading = payload.loadingExperience as
    | { overall_category?: string; metrics?: Record<string, { percentile?: number }> }
    | undefined;
  const fieldMetrics = loading?.metrics;
  const field: CrUxFieldMetrics | undefined =
    fieldMetrics && Object.keys(fieldMetrics).length > 0
      ? {
          ...(typeof fieldMetrics.LARGEST_CONTENTFUL_PAINT_MS?.percentile === 'number'
            ? { lcpMs: fieldMetrics.LARGEST_CONTENTFUL_PAINT_MS.percentile }
            : {}),
          ...(typeof fieldMetrics.INTERACTION_TO_NEXT_PAINT?.percentile === 'number'
            ? { inpMs: fieldMetrics.INTERACTION_TO_NEXT_PAINT.percentile }
            : {}),
          ...(typeof fieldMetrics.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile === 'number'
            ? { cls: Number((fieldMetrics.CUMULATIVE_LAYOUT_SHIFT_SCORE.percentile / 100).toFixed(3)) }
            : {}),
          ...(loading?.overall_category ? { overallCategory: loading.overall_category } : {}),
        }
      : undefined;

  if (field?.lcpMs !== undefined && field.lcpMs > 2500) {
    findings.push(
      createFinding({
        code: 'CWV_FIELD_LCP_POOR',
        category: 'performance',
        severity: field.lcpMs > 4000 ? 'high' : 'medium',
        evidence: 'confirmed',
        message: `CrUX p75 LCP is ${(field.lcpMs / 1000).toFixed(2)}s (target <= 2.5s).`,
        fix: 'Optimize hero image delivery, server TTFB, and remove render-blocking resources.',
      }),
    );
  }
  if (field?.inpMs !== undefined && field.inpMs > 200) {
    findings.push(
      createFinding({
        code: 'CWV_FIELD_INP_POOR',
        category: 'performance',
        severity: field.inpMs > 500 ? 'high' : 'medium',
        evidence: 'confirmed',
        message: `CrUX p75 INP is ${field.inpMs}ms (target <= 200ms).`,
        fix: 'Break up long main-thread tasks, reduce DOM size, and trim third-party scripts.',
      }),
    );
  }
  if (field?.cls !== undefined && field.cls > 0.1) {
    findings.push(
      createFinding({
        code: 'CWV_FIELD_CLS_POOR',
        category: 'performance',
        severity: field.cls > 0.25 ? 'high' : 'medium',
        evidence: 'confirmed',
        message: `CrUX p75 CLS is ${field.cls} (target <= 0.1).`,
        fix: 'Reserve explicit dimensions on images/videos/embeds and use font-display: swap.',
      }),
    );
  }

  if (!field && lab) {
    if (lab.lcpMs !== undefined && lab.lcpMs > 2500) {
      findings.push(
        createFinding({
          code: 'LAB_LCP_SLOW',
          category: 'performance',
          severity: lab.lcpMs > 4000 ? 'high' : 'medium',
          evidence: 'confirmed',
          message: `Lighthouse lab LCP is ${(lab.lcpMs / 1000).toFixed(2)}s (target <= 2.5s).`,
          fix: 'Preload LCP image, optimize hero payload, and improve TTFB.',
        }),
      );
    }
    if (lab.cls !== undefined && lab.cls > 0.1) {
      findings.push(
        createFinding({
          code: 'LAB_CLS_HIGH',
          category: 'performance',
          severity: lab.cls > 0.25 ? 'high' : 'medium',
          evidence: 'confirmed',
          message: `Lighthouse lab CLS is ${lab.cls} (target <= 0.1).`,
          fix: 'Add explicit width/height on media and avoid late-injected layout shifts.',
        }),
      );
    }
    if (lab.tbtMs !== undefined && lab.tbtMs > 200) {
      findings.push(
        createFinding({
          code: 'LAB_TBT_HIGH',
          category: 'performance',
          severity: lab.tbtMs > 600 ? 'high' : 'medium',
          evidence: 'best-practice',
          message: `Lighthouse lab Total Blocking Time is ${lab.tbtMs}ms (target <= 200ms).`,
          fix: 'Split large JS chunks and defer non-critical scripts.',
        }),
      );
    }
  }

  return {
    ...(lab ? { lab } : {}),
    ...(field ? { field } : {}),
    findings,
  };
}

export async function runLocalLighthouse(
  url: string,
  tool: 'lighthouse' | 'unlighthouse',
): Promise<ExternalPerformanceResult> {
  const isWin = process.platform === 'win32';
  const command = isWin ? 'cmd.exe' : 'npx';
  const npxPrefix = isWin ? ['/d', '/c', 'npx'] : [];
  try {
    if (tool === 'lighthouse') {
      const { stdout } = await execFileAsync(
        command,
        [
          ...npxPrefix,
          '-y',
          'lighthouse',
          url,
          '--output=json',
          '--quiet',
          '--chrome-flags=--headless=new --no-sandbox',
        ],
        { maxBuffer: 25 * 1024 * 1024, timeout: 90_000 },
      );
      const parsed = JSON.parse(stdout) as Record<string, unknown>;
      const result = parsePsiPayload({ lighthouseResult: parsed }, 'mobile');
      if (result.lab) result.lab.source = 'lighthouse';
      return result;
    }

    const { stdout } = await execFileAsync(
      command,
      [...npxPrefix, '-y', '@unlighthouse/cli', '--site', url, '--ci', '--reporter', 'jsonSimple'],
      { maxBuffer: 25 * 1024 * 1024, timeout: 120_000 },
    );
    const match = stdout.match(/\{[\s\S]*\}/);
    if (!match) {
      return { findings: [], error: 'Unlighthouse completed but did not emit JSON summary.' };
    }
    const parsed = JSON.parse(match[0]) as {
      summary?: { score?: number };
    };
    const score = typeof parsed.summary?.score === 'number' ? Math.round(parsed.summary.score * 100) : undefined;
    return {
      ...(score !== undefined
        ? { lab: { source: 'unlighthouse', strategy: 'mobile', performanceScore: score } }
        : {}),
      findings: [],
    };
  } catch (err) {
    return {
      findings: [],
      error: `${tool} execution failed (ensure Chrome/Chromium is available or use --psi): ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
