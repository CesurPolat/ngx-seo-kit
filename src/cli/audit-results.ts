import type { AuditReport } from '../audit/types.js';
import type { WebquirerChoice } from '@cesur_polat/webquirer';

export function auditResults(report: AuditReport, selected = 'overview') {
  const category = report.categories.find(item => item.id === selected);
  const findings = report.findings
    .filter(item => !category || item.category === category.id)
    .sort((a, b) => b.priorityScore - a.priorityScore);
  const choices: WebquirerChoice[] = [
    category
      ? { name: 'Back to audit overview', value: 'overview' }
      : { name: 'Back to main menu', value: 'menu' },
  ];
  const score = report.score + '/100 | Grade ' + report.grade + ' | ' + (report.passed ? 'Passed' : 'Failed');
  const details = [
    report.target, report.pagesAudited + (report.pagesAudited === 1 ? ' page' : ' pages'), report.findings.length + ' findings',
    'Minimum score: ' + report.minScore, report.summary.imageCount + ' images',
    report.labPerformance?.performanceScore !== undefined
      ? report.labPerformance.source + ' performance: ' + report.labPerformance.performanceScore + '/100'
      : undefined,
    report.performanceBridgeError,
  ].filter(Boolean).join(' | ');

  if (!category) {
    for (const item of report.categories) {
      choices.push({
        name: item.label + ' | ' + (item.score === null ? 'Not measured' : item.score + '/100'),
        description: item.status.replaceAll('_', ' ') + ' | ' + item.findingsCount + (item.findingsCount === 1 ? ' finding' : ' findings'),
        value: item.id,
      });
    }
  }
  for (const [index, item] of (category ? findings : findings.slice(0, 5)).entries()) {
    choices.push({
      name: '[' + item.priorityBand + ' / ' + item.severity + '] ' + item.message,
      description: [item.code, item.evidence, item.target, 'Fix: ' + item.fix].filter(Boolean).join(' | '),
      value: 'finding-' + index,
    });
  }
  return {
    title: 'SEO audit | ' + score,
    questions: [{
      name: 'auditView', type: 'select' as const, presentation: 'buttons' as const,
      message: category
        ? category.label + ' | ' + findings.length + (findings.length === 1 ? ' finding.' : ' findings.') + ' Press Continue to return to the overview.'
        : details + '. Select a category or top finding and press Continue for details.',
      choices, default: choices[0]!.value, required: true,
    }],
  };
}

export function nextAuditView(report: AuditReport, view: string, selection: string) {
  if (!selection.startsWith('finding-')) return selection;
  if (view !== 'overview') return 'overview';
  return [...report.findings].sort((a,b) => b.priorityScore - a.priorityScore)
    [Number(selection.slice(8))]?.category ?? 'overview';
}
