import type {
  AuditCategoryId,
  AuditCategoryResult,
  AuditFinding,
  AuditFindingInput,
  AuditGrade,
  AuditPriorityBand,
  AuditSeverity,
} from './types.js';

export const CATEGORY_DEFINITIONS: ReadonlyArray<{
  id: AuditCategoryId;
  label: string;
  weight: number;
}> = [
  { id: 'crawlability', label: 'Crawlability & Sitemap', weight: 12 },
  { id: 'indexability', label: 'Indexability & Canonical', weight: 12 },
  { id: 'metadata', label: 'Metadata & Social', weight: 12 },
  { id: 'structured-data', label: 'Structured Data (JSON-LD)', weight: 12 },
  { id: 'rendering', label: 'SSR, Rendering & DOM', weight: 12 },
  { id: 'performance', label: 'Performance & Assets', weight: 15 },
  { id: 'on-page', label: 'On-Page & Accessibility', weight: 10 },
  { id: 'geo', label: 'GEO & AI Search', weight: 10 },
  { id: 'security', label: 'Transport & Security', weight: 5 },
];

const SEVERITY_PENALTY: Record<AuditSeverity, number> = {
  critical: 35,
  high: 20,
  medium: 10,
  low: 5,
  info: 0,
};

const DEFAULT_IMPACT: Record<AuditSeverity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

const DEFAULT_EFFORT: Record<AuditSeverity, number> = {
  critical: 2,
  high: 2,
  medium: 2,
  low: 1,
  info: 1,
};

const DEFAULT_RISK: Record<AuditSeverity, number> = {
  critical: 2,
  high: 1,
  medium: 1,
  low: 1,
  info: 1,
};

export function createFinding(input: AuditFindingInput): AuditFinding {
  const impact = clamp(input.impact ?? DEFAULT_IMPACT[input.severity], 1, 5);
  const effort = clamp(input.effort ?? DEFAULT_EFFORT[input.severity], 1, 5);
  const risk = clamp(input.risk ?? DEFAULT_RISK[input.severity], 1, 3);
  const priorityScore = Number(((impact * 2) / (effort + risk)).toFixed(2));
  const priorityBand: AuditPriorityBand =
    input.severity === 'critical' || (input.severity === 'high' && priorityScore >= 2.0)
      ? 'P0'
      : input.severity === 'high' || (input.severity === 'medium' && priorityScore >= 1.5)
        ? 'P1'
        : 'P2';

  return {
    ...input,
    impact,
    effort,
    risk,
    priorityScore,
    priorityBand,
    fixableByNgxSeoKit: Boolean(input.fixableByNgxSeoKit),
  };
}

export function scoreCategories(
  findings: readonly AuditFinding[],
  measuredCategories: ReadonlySet<AuditCategoryId>,
): { categories: AuditCategoryResult[]; score: number; grade: AuditGrade } {
  const categories: AuditCategoryResult[] = CATEGORY_DEFINITIONS.map((definition) => {
    const measured = measuredCategories.has(definition.id);
    const matching = findings.filter((item) => item.category === definition.id);
    if (!measured) {
      return {
        id: definition.id,
        label: definition.label,
        weight: definition.weight,
        measured: false,
        score: null,
        status: 'not_measured',
        findingsCount: matching.length,
      };
    }

    const penalty = matching.reduce((sum, item) => sum + SEVERITY_PENALTY[item.severity], 0);
    const score = Math.max(0, 100 - penalty);
    const hasCritical = matching.some((item) => item.severity === 'critical');
    const status =
      hasCritical || score < 60 ? 'fail' : score < 85 ? 'warn' : 'pass';

    return {
      id: definition.id,
      label: definition.label,
      weight: definition.weight,
      measured: true,
      score,
      status,
      findingsCount: matching.length,
    };
  });

  const measuredList = categories.filter((item) => item.measured && item.score !== null);
  const totalWeight = measuredList.reduce((sum, item) => sum + item.weight, 0);
  let score =
    totalWeight > 0
      ? Math.round(
          measuredList.reduce((sum, item) => sum + (item.score ?? 0) * item.weight, 0) / totalWeight,
        )
      : 0;

  const hasCritical = findings.some((item) => item.severity === 'critical');
  const hasHigh = findings.some((item) => item.severity === 'high');
  if (hasCritical) score = Math.min(score, 59);
  else if (hasHigh) score = Math.min(score, 84);

  return { categories, score, grade: scoreToGrade(score) };
}

export function sortFindings(findings: readonly AuditFinding[]): AuditFinding[] {
  const severityRank: Record<AuditSeverity, number> = {
    critical: 0,
    high: 1,
    medium: 2,
    low: 3,
    info: 4,
  };
  return [...findings].sort((a, b) => {
    if (severityRank[a.severity] !== severityRank[b.severity]) {
      return severityRank[a.severity] - severityRank[b.severity];
    }
    return b.priorityScore - a.priorityScore;
  });
}

export function scoreToGrade(score: number): AuditGrade {
  if (score >= 90) return 'A';
  if (score >= 75) return 'B';
  if (score >= 60) return 'C';
  if (score >= 40) return 'D';
  return 'F';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
