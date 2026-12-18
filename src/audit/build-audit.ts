import { access, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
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
import { inspectImageFile } from './image-inspector.js';
import { analyzeRobotsTxt } from './robots-analyzer.js';
import { scoreCategories, sortFindings } from './scoring.js';
import type {
  AuditCategoryId,
  AuditFinding,
  AuditOptions,
  AuditReport,
  InspectedImage,
} from './types.js';

const BUILD_MEASURED_CATEGORIES = new Set<AuditCategoryId>([
  'crawlability',
  'indexability',
  'metadata',
  'structured-data',
  'rendering',
  'performance',
  'on-page',
  'geo',
]);

export async function runBuildAudit(options: AuditOptions): Promise<AuditReport> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const dir = resolve(cwd, options.dir ?? (await detectBuildDir(cwd)));
  const indexPath = join(dir, 'index.html');

  const html = await readFile(indexPath, 'utf8').catch(() => {
    throw new Error(`Could not find index.html in build directory "${dir}". Pass --dir <path>.`);
  });

  const doc = parseHtmlDocument(html);
  const robotsText = await readOptionalText(join(dir, 'robots.txt'));
  const sitemapXml = await readOptionalText(join(dir, 'sitemap.xml'));
  const hasStatic404 = await pathExists(join(dir, '404.html'));
  const hasLlmsTxt = await pathExists(join(dir, 'llms.txt'));
  const robots = analyzeRobotsTxt(robotsText);

  const htmlFiles = await collectHtmlFiles(dir);
  const duplicateTitles = await findDuplicateTitles(htmlFiles);

  const inspectedImages: InspectedImage[] = [];
  for (const img of doc.images) {
    const localPath = resolveLocalAssetPath(dir, img.src);
    if (!localPath || !(await pathExists(localPath))) continue;
    try {
      const { bytes, info } = await inspectImageFile(localPath);
      inspectedImages.push({
        src: img.src,
        filePath: localPath,
        bytes,
        format: info.format,
        ...(info.width > 0 ? { naturalWidth: info.width } : {}),
        ...(info.height > 0 ? { naturalHeight: info.height } : {}),
        ...(img.width ? { htmlWidth: img.width } : {}),
        ...(img.height ? { htmlHeight: img.height } : {}),
        ...(img.alt !== undefined ? { alt: img.alt } : {}),
        hasAlt: img.hasAlt,
        ...(img.loading ? { loading: img.loading } : {}),
        ...(img.fetchpriority ? { fetchpriority: img.fetchpriority } : {}),
      });
    } catch {
      // Ignore unreadable asset
    }
  }

  let initialJsBytes = 0;
  let initialJsGzipBytes = 0;
  for (const script of doc.scripts) {
    if (!script.src) continue;
    const localPath = resolveLocalAssetPath(dir, script.src);
    if (!localPath || !(await pathExists(localPath))) continue;
    try {
      const buf = await readFile(localPath);
      initialJsBytes += buf.byteLength;
      initialJsGzipBytes += gzipSync(buf).byteLength;
    } catch {
      // Ignore unreadable script
    }
  }

  let totalCssBytes = doc.inlineStyleBytes;
  const cssContents: string[] = [];
  for (const link of doc.links) {
    if (!link.rel.includes('stylesheet') || !link.href) continue;
    const localPath = resolveLocalAssetPath(dir, link.href);
    if (!localPath || !(await pathExists(localPath))) continue;
    try {
      const buf = await readFile(localPath);
      totalCssBytes += buf.byteLength;
      cssContents.push(buf.toString('utf8'));
    } catch {
      // Ignore unreadable stylesheet
    }
  }

  const hasIndexNowKey = await detectIndexNowKeyFile(dir);
  const deepFindings = await runDeepSeoChecks({
    mode: 'build',
    rawHtml: html,
    doc,
    inspectedImages,
    cssContents,
    ...(sitemapXml !== undefined ? { sitemapXml } : {}),
    hasIndexNowKey,
  });

  const findings: AuditFinding[] = sortFindings([
    ...runCrawlAndIndexChecks({
      mode: 'build',
      target: dir,
      doc,
      robots,
      ...(sitemapXml !== undefined ? { sitemapXml } : {}),
      hasStatic404,
    }),
    ...runMetaAndSchemaChecks(doc, duplicateTitles),
    ...runRenderAndPerfChecks({
      mode: 'build',
      doc,
      inspectedImages,
      ...(initialJsBytes > 0 ? { initialJsBytes, initialJsGzipBytes } : {}),
    }),
    ...runOnPageGeoSecurityChecks({
      mode: 'build',
      doc,
      robots,
      hasLlmsTxt,
    }),
    ...deepFindings,
  ]);

  const { categories, score, grade } = scoreCategories(findings, BUILD_MEASURED_CATEGORIES);
  const minScore = options.minScore ?? 70;
  const hasCritical = findings.some((f) => f.severity === 'critical');
  const hasStrictFailure = Boolean(
    options.strict && findings.some((f) => f.severity === 'critical' || f.severity === 'high'),
  );
  const passed = score >= minScore && !hasCritical && !hasStrictFailure;

  const seenHeaviest = new Set<string>();
  const heaviestImages = [...inspectedImages]
    .sort((a, b) => b.bytes - a.bytes)
    .filter((img) => {
      if (seenHeaviest.has(img.src)) return false;
      seenHeaviest.add(img.src);
      return true;
    })
    .slice(0, 5)
    .map((img) => ({
      src: img.src,
      bytes: img.bytes,
      format: img.format,
      ...(img.naturalWidth && img.naturalHeight
        ? { natural: `${img.naturalWidth}x${img.naturalHeight}` }
        : {}),
      ...(img.htmlWidth && img.htmlHeight ? { html: `${img.htmlWidth}x${img.htmlHeight}` } : {}),
    }));

  const report: AuditReport = {
    mode: 'build',
    target: dir,
    passed,
    score,
    grade,
    minScore,
    pagesAudited: Math.max(1, htmlFiles.length),
    categories,
    findings,
    robots,
    summary: {
      htmlBytes: doc.htmlBytes,
      wordCount: doc.wordCount,
      domNodeCount: doc.domNodeCount,
      ...(initialJsBytes > 0 ? { initialJsBytes, initialJsGzipBytes } : {}),
      totalCssBytes,
      imageCount: doc.images.length,
      heaviestImages,
    },
    cwvFieldData: 'not_measured',
  };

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

async function detectIndexNowKeyFile(dir: string): Promise<boolean> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile() || !/^[a-zA-Z0-9-]{8,128}\.txt$/.test(entry.name)) continue;
    const key = entry.name.slice(0, -4);
    const body = (await readOptionalText(join(dir, entry.name)))?.trim();
    if (body === key) return true;
  }
  return false;
}

async function detectBuildDir(cwd: string): Promise<string> {
  if (await pathExists(join(cwd, 'docs', 'index.html'))) return join(cwd, 'docs');
  const distDir = join(cwd, 'dist');
  if (await pathExists(distDir)) {
    const entries = await readdir(distDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const browserDir = join(distDir, entry.name, 'browser');
      if (await pathExists(join(browserDir, 'index.html'))) return browserDir;
      const directDir = join(distDir, entry.name);
      if (await pathExists(join(directDir, 'index.html'))) return directDir;
    }
  }
  return join(cwd, 'dist');
}

async function collectHtmlFiles(dir: string): Promise<string[]> {
  const results: string[] = [];
  const walk = async (current: string): Promise<void> => {
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const fullPath = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath);
      } else if (
        entry.isFile() &&
        entry.name.endsWith('.html') &&
        entry.name !== 'index.csr.html' &&
        entry.name !== '404.html'
      ) {
        results.push(fullPath);
      }
    }
  };
  await walk(dir);
  return results;
}

async function findDuplicateTitles(htmlFiles: readonly string[]): Promise<string[]> {
  if (htmlFiles.length <= 1) return [];
  const counts = new Map<string, number>();
  for (const file of htmlFiles.slice(0, 100)) {
    const content = await readOptionalText(file);
    if (!content) continue;
    const match = content.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const title = match?.[1]?.trim();
    if (title) counts.set(title, (counts.get(title) ?? 0) + 1);
  }
  return [...counts.entries()].filter(([, count]) => count > 1).map(([title]) => title);
}

function resolveLocalAssetPath(dir: string, assetRef: string): string | undefined {
  if (!assetRef || /^https?:\/\//i.test(assetRef) || assetRef.startsWith('data:')) {
    return undefined;
  }
  const clean = assetRef.split(/[?#]/)[0]?.replace(/^\/+/, '');
  if (!clean) return undefined;
  return join(dir, clean);
}

async function readOptionalText(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}
