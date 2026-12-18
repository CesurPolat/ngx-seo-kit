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
    lines.push('AI Crawler Access (via robots.txt):');
    lines.push(
      `  Search Citability: ${allowedSearch.length}/${report.robots.searchBots.length} allowed` +
        (blockedSearch.length > 0 ? ` (blocked: ${blockedSearch.join(', ')})` : ''),
    );
    lines.push(
      `  Training Crawlers: ${blockedTraining.length > 0 ? `blocked (${blockedTraining.join(', ')})` : 'all allowed'}`,
    );
  }

  if (report.labPerformance || report.cwvFieldData !== 'not_measured' || report.performanceBridgeError) {
    lines.push('');
    lines.push('Lab & Field Performance (Lighthouse / CrUX):');
    if (report.labPerformance) {
      const lab = report.labPerformance;
      lines.push(
        `  Lab (${lab.source}/${lab.strategy}): Perf ${lab.performanceScore ?? 'n/a'} | A11y ${lab.accessibilityScore ?? 'n/a'} | BP ${lab.bestPracticesScore ?? 'n/a'} | SEO ${lab.seoScore ?? 'n/a'}`,
      );
      if (
        lab.fcpMs !== undefined ||
        lab.speedIndexMs !== undefined ||
        lab.lcpMs !== undefined ||
        lab.tbtMs !== undefined ||
        lab.cls !== undefined
      ) {
        lines.push(
          `  Lab Metrics: FCP ${lab.fcpMs !== undefined ? `${(lab.fcpMs / 1000).toFixed(2)}s` : 'n/a'} | SI ${lab.speedIndexMs !== undefined ? `${(lab.speedIndexMs / 1000).toFixed(2)}s` : 'n/a'} | LCP ${lab.lcpMs !== undefined ? `${(lab.lcpMs / 1000).toFixed(2)}s` : 'n/a'} | TBT ${lab.tbtMs !== undefined ? `${lab.tbtMs}ms` : 'n/a'} | CLS ${lab.cls ?? 'n/a'}`,
        );
      }
      if (lab.diagnostics && lab.diagnostics.length > 0) {
        lines.push('  Top Lighthouse Diagnostics:');
        for (const diag of lab.diagnostics) {
          lines.push(
            `    - [${diag.score}/100] ${diag.title}${diag.displayValue ? ` (${diag.displayValue})` : ''} [${diag.id}]`,
          );
        }
      }
    }
    if (report.cwvFieldData !== 'not_measured') {
      const field = report.cwvFieldData;
      lines.push(
        `  CrUX Field (p75): LCP ${field.lcpMs !== undefined ? `${(field.lcpMs / 1000).toFixed(2)}s` : 'n/a'} | INP ${field.inpMs !== undefined ? `${field.inpMs}ms` : 'n/a'} | CLS ${field.cls ?? 'n/a'} (${field.overallCategory ?? 'measured'})`,
      );
    }
    if (report.performanceBridgeError) {
      lines.push(`  Note: ${report.performanceBridgeError}`);
    }
  }

  if (report.drift) {
    lines.push('');
    lines.push(
      `SEO Drift vs Baseline (${report.drift.baselineCapturedAt}): score delta ${report.drift.scoreDelta >= 0 ? `+${report.drift.scoreDelta}` : report.drift.scoreDelta}, ${report.drift.regressions} regression(s)`,
    );
    for (const item of report.drift.items) {
      lines.push(`  [${item.severity.toUpperCase()}] ${item.field}: ${item.message}`);
    }
  }

  if (report.baselineSavedPath) {
    lines.push('');
    lines.push(`Baseline saved: ${report.baselineSavedPath}`);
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
