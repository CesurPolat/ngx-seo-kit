import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ParsedHtmlDocument } from './html-parser.js';
import { getMetaContent } from './html-parser.js';
import type { AuditReport } from './types.js';

export interface SeoDriftSnapshot {
  capturedAt: string;
  target: string;
  mode: AuditReport['mode'];
  score: number;
  grade: AuditReport['grade'];
  title?: string;
  description?: string;
  canonical?: string;
  robotsMeta?: string;
  h1: string[];
  jsonLdHash: string;
  categoryScores: Record<string, number | null>;
}

export interface SeoDriftDiffItem {
  severity: 'critical' | 'warning' | 'info';
  field: string;
  message: string;
  before?: string;
  after?: string;
}

export interface SeoDriftComparison {
  baselinePath: string;
  baselineCapturedAt: string;
  scoreDelta: number;
  regressions: number;
  items: SeoDriftDiffItem[];
}

export const DEFAULT_BASELINE_FILE = '.ngx-seo-baseline.json';

export function buildDriftSnapshot(
  report: AuditReport,
  doc: ParsedHtmlDocument,
): SeoDriftSnapshot {
  const canonical = doc.links.find((l) => l.rel.split(/\s+/).includes('canonical'))?.href;
  const description = getMetaContent(doc, 'description', 'name');
  const robotsMeta = getMetaContent(doc, 'robots', 'name');
  const jsonLdHash = createHash('sha256')
    .update(doc.jsonLdScripts.join('\n'))
    .digest('hex')
    .slice(0, 16);

  const categoryScores: Record<string, number | null> = {};
  for (const cat of report.categories) {
    categoryScores[cat.id] = cat.score;
  }

  return {
    capturedAt: new Date().toISOString(),
    target: report.target,
    mode: report.mode,
    score: report.score,
    grade: report.grade,
    ...(doc.title ? { title: doc.title } : {}),
    ...(description ? { description } : {}),
    ...(canonical ? { canonical } : {}),
    ...(robotsMeta ? { robotsMeta } : {}),
    h1: doc.headings.filter((h) => h.level === 1).map((h) => h.text),
    jsonLdHash,
    categoryScores,
  };
}

export async function saveDriftBaseline(
  snapshot: SeoDriftSnapshot,
  filePath: string,
): Promise<string> {
  const resolved = resolve(filePath);
  await writeFile(resolved, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  return resolved;
}

export async function compareDriftBaseline(
  current: SeoDriftSnapshot,
  filePath: string,
): Promise<SeoDriftComparison> {
  const resolved = resolve(filePath);
  const raw = await readFile(resolved, 'utf8').catch(() => {
    throw new Error(
      `SEO baseline not found at "${resolved}". Run "npx ngx-seo-kit audit --baseline" first.`,
    );
  });
  const previous = JSON.parse(raw) as SeoDriftSnapshot;
  const items: SeoDriftDiffItem[] = [];
  const scoreDelta = current.score - previous.score;

  if (previous.canonical !== current.canonical) {
    items.push({
      severity: 'critical',
      field: 'canonical',
      message: 'Canonical URL changed compared to baseline.',
      before: previous.canonical ?? '(none)',
      after: current.canonical ?? '(none)',
    });
  }

  if ((previous.robotsMeta ?? '') !== (current.robotsMeta ?? '')) {
    const addedNoindex = /\bnoindex\b/i.test(current.robotsMeta ?? '');
    items.push({
      severity: addedNoindex ? 'critical' : 'warning',
      field: 'robots',
      message: addedNoindex
        ? 'Meta robots introduced noindex compared to baseline!'
        : 'Meta robots directive changed compared to baseline.',
      before: previous.robotsMeta ?? '(none)',
      after: current.robotsMeta ?? '(none)',
    });
  }

  if ((previous.title ?? '') !== (current.title ?? '')) {
    items.push({
      severity: 'warning',
      field: 'title',
      message: '<title> changed compared to baseline.',
      before: previous.title ?? '(none)',
      after: current.title ?? '(none)',
    });
  }

  if ((previous.description ?? '') !== (current.description ?? '')) {
    items.push({
      severity: 'warning',
      field: 'description',
      message: '<meta name="description"> changed compared to baseline.',
      before: previous.description ?? '(none)',
      after: current.description ?? '(none)',
    });
  }

  if (previous.h1.join(' | ') !== current.h1.join(' | ')) {
    items.push({
      severity: 'warning',
      field: 'h1',
      message: '<h1> heading(s) changed compared to baseline.',
      before: previous.h1.join(' | ') || '(none)',
      after: current.h1.join(' | ') || '(none)',
    });
  }

  if (previous.jsonLdHash !== current.jsonLdHash) {
    items.push({
      severity: 'warning',
      field: 'jsonLd',
      message: 'JSON-LD structured data changed compared to baseline.',
      before: previous.jsonLdHash,
      after: current.jsonLdHash,
    });
  }

  if (scoreDelta <= -10) {
    items.push({
      severity: 'critical',
      field: 'score',
      message: `Audit score dropped by ${Math.abs(scoreDelta)} points (${previous.score} -> ${current.score}).`,
      before: String(previous.score),
      after: String(current.score),
    });
  } else if (scoreDelta < 0) {
    items.push({
      severity: 'warning',
      field: 'score',
      message: `Audit score decreased by ${Math.abs(scoreDelta)} points (${previous.score} -> ${current.score}).`,
      before: String(previous.score),
      after: String(current.score),
    });
  } else if (scoreDelta > 0) {
    items.push({
      severity: 'info',
      field: 'score',
      message: `Audit score improved by +${scoreDelta} points (${previous.score} -> ${current.score}).`,
      before: String(previous.score),
      after: String(current.score),
    });
  }

  const regressions = items.filter((i) => i.severity === 'critical' || i.severity === 'warning').length;
  return {
    baselinePath: resolved,
    baselineCapturedAt: previous.capturedAt,
    scoreDelta,
    regressions,
    items,
  };
}
