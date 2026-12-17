import type { AuditReport } from './types.js';

export function formatAuditReport(report: AuditReport): string {
  const lines: string[] = [];
  const icon = report.passed ? '✔' : '✖';
  lines.push('');
  lines.push(
    `${icon} SEO Audit ${report.passed ? 'PASSED' : 'FAILED'} — Score: ${report.score}/100 (Grade ${report.grade}, min ${report.minScore})`,
  );
  lines.push(`  Mode: ${report.mode} | Target: ${report.target} | Pages: ${report.pagesAudited}`);
  lines.push(
    `  HTML: ${(report.summary.htmlBytes / 1024).toFixed(1)} KB | Words: ${report.summary.wordCount} | DOM: ${report.summary.domNodeCount} | Images: ${report.summary.imageCount}` +
      (report.summary.initialJsGzipBytes !== undefined
        ? ` | Initial JS: ${(report.summary.initialJsGzipBytes / 1024).toFixed(1)} KB gzip`
        : '') +
      (report.summary.ttfbMs !== undefined ? ` | TTFB: ${report.summary.ttfbMs} ms` : ''),
  );
  lines.push('');
  lines.push('Category Breakdown:');
  for (const cat of report.categories) {
    const scoreText = cat.measured && cat.score !== null ? `${String(cat.score).padStart(3)}/100` : '  n/a  ';
    const statusText = cat.status.padEnd(12);
    lines.push(
      `  ${cat.label.padEnd(28)} ${scoreText}  [${statusText}]  (${cat.findingsCount} finding${cat.findingsCount === 1 ? '' : 's'})`,
    );
  }

  if (report.summary.heaviestImages.length > 0) {
    lines.push('');
    lines.push('Heaviest Local Images:');
    for (const img of report.summary.heaviestImages) {
      const dims =
        img.natural || img.html
          ? ` (${img.natural ?? '?'} natural${img.html ? ` vs ${img.html} HTML` : ''})`
          : '';
      lines.push(
        `  - ${img.src} — ${(img.bytes / 1024).toFixed(1)} KB [${img.format.toUpperCase()}]${dims}`,
      );
    }
  }

  if (report.robots) {
    const allowedSearch = report.robots.searchBots.filter((b) => b.allowed).map((b) => b.bot);
    const blockedSearch = report.robots.searchBots.filter((b) => !b.allowed).map((b) => b.bot);
    const blockedTraining = report.robots.trainingBots.filter((b) => !b.allowed).map((b) => b.bot);
    lines.push('');
    lines.push('AI Crawler Access:');
    lines.push(
      `  Search Citability: ${allowedSearch.length}/${report.robots.searchBots.length} allowed` +
        (blockedSearch.length > 0 ? ` (blocked: ${blockedSearch.join(', ')})` : ''),
    );
    lines.push(
      `  Training Crawlers: ${blockedTraining.length > 0 ? `blocked (${blockedTraining.join(', ')})` : 'all allowed'}`,
    );
  }

  const actionable = report.findings.filter((f) => f.severity !== 'info');
  const infos = report.findings.filter((f) => f.severity === 'info');

  if (actionable.length > 0) {
    lines.push('');
    lines.push(`Actionable Fixes (${actionable.length}):`);
    for (const item of actionable) {
      const badge = `[${item.priorityBand} ${item.severity.toUpperCase()}]`;
      lines.push(`  ${badge} ${item.code}: ${item.message}`);
      lines.push(`    Fix: ${item.fix}`);
    }
  } else {
    lines.push('');
    lines.push('No actionable issues found.');
  }

  if (infos.length > 0) {
    lines.push('');
    lines.push('Informational Notes (0 score penalty):');
    for (const item of infos) {
      lines.push(`  [INFO] ${item.code}: ${item.message}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}
