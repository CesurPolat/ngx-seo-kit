export type AuditCategoryId =
  | 'crawlability'
  | 'indexability'
  | 'metadata'
  | 'structured-data'
  | 'rendering'
  | 'performance'
  | 'on-page'
  | 'geo'
  | 'security';

export type AuditSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type AuditEvidence = 'confirmed' | 'best-practice' | 'correlation' | 'experimental' | 'info';
export type AuditPriorityBand = 'P0' | 'P1' | 'P2';
export type AuditGrade = 'A' | 'B' | 'C' | 'D' | 'F';
export type AuditMode = 'build' | 'live';

export interface AuditFindingInput {
  code: string;
  category: AuditCategoryId;
  severity: AuditSeverity;
  evidence: AuditEvidence;
  message: string;
  fix: string;
  target?: string;
  impact?: number;
  effort?: number;
  risk?: number;
  fixableByNgxSeoKit?: boolean;
}

export interface AuditFinding extends AuditFindingInput {
  impact: number;
  effort: number;
  risk: number;
  priorityScore: number;
  priorityBand: AuditPriorityBand;
  fixableByNgxSeoKit: boolean;
}

export interface AuditCategoryResult {
  id: AuditCategoryId;
  label: string;
  weight: number;
  measured: boolean;
  score: number | null;
  status: 'pass' | 'warn' | 'fail' | 'not_measured';
  findingsCount: number;
}

export interface ImageDimensionInfo {
  width: number;
  height: number;
  format: 'png' | 'jpeg' | 'webp' | 'gif' | 'avif' | 'svg' | 'unknown';
}

export interface InspectedImage {
  src: string;
  filePath?: string;
  bytes: number;
  format: ImageDimensionInfo['format'];
  naturalWidth?: number;
  naturalHeight?: number;
  htmlWidth?: number;
  htmlHeight?: number;
  alt?: string;
  hasAlt: boolean;
  loading?: string;
  fetchpriority?: string;
}

export interface CrawlerStatus {
  bot: string;
  owner: string;
  role: 'search' | 'training';
  allowed: boolean;
}

export interface RobotsAnalysis {
  present: boolean;
  blocksAll: boolean;
  blocksRenderAssets: string[];
  sitemaps: string[];
  searchBots: CrawlerStatus[];
  trainingBots: CrawlerStatus[];
}

export interface AuditAssetSummary {
  htmlBytes: number;
  wordCount: number;
  domNodeCount: number;
  initialJsBytes?: number;
  initialJsGzipBytes?: number;
  totalCssBytes?: number;
  imageCount: number;
  heaviestImages: Array<{
    src: string;
    bytes: number;
    format: string;
    natural?: string;
    html?: string;
  }>;
  ttfbMs?: number;
  contentEncoding?: string;
}

import type { SeoDriftComparison } from './drift.js';
import type { CrUxFieldMetrics, LabPerformanceMetrics } from './performance-bridge.js';

export interface AuditOptions {
  cwd?: string;
  dir?: string;
  url?: string;
  minScore?: number;
  strict?: boolean;
  timeoutMs?: number;
  psi?: boolean;
  psiKey?: string;
  lighthouse?: boolean;
  unlighthouse?: boolean;
  baseline?: boolean;
  compare?: boolean;
  baselinePath?: string;
}

export interface AuditReport {
  mode: AuditMode;
  target: string;
  passed: boolean;
  score: number;
  grade: AuditGrade;
  minScore: number;
  pagesAudited: number;
  categories: AuditCategoryResult[];
  findings: AuditFinding[];
  robots?: RobotsAnalysis;
  summary: AuditAssetSummary;
  cwvFieldData: 'not_measured' | CrUxFieldMetrics;
  labPerformance?: LabPerformanceMetrics;
  performanceBridgeError?: string;
  baselineSavedPath?: string;
  drift?: SeoDriftComparison;
}
