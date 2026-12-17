import { runBuildAudit } from './build-audit.js';
import { runLiveAudit } from './live-audit.js';
import type { AuditOptions, AuditReport } from './types.js';

export { formatAuditReport } from './reporter.js';
export { parseHtmlDocument } from './html-parser.js';
export { inspectImageFile, parseImageDimensions } from './image-inspector.js';
export { analyzeRobotsTxt } from './robots-analyzer.js';
export { createFinding, scoreCategories, scoreToGrade } from './scoring.js';
export type {
  AuditAssetSummary,
  AuditCategoryId,
  AuditCategoryResult,
  AuditEvidence,
  AuditFinding,
  AuditFindingInput,
  AuditGrade,
  AuditMode,
  AuditOptions,
  AuditPriorityBand,
  AuditReport,
  AuditSeverity,
  CrawlerStatus,
  ImageDimensionInfo,
  InspectedImage,
  RobotsAnalysis,
} from './types.js';

export async function runSeoAudit(options: AuditOptions = {}): Promise<AuditReport> {
  if (options.url) {
    return runLiveAudit(options);
  }
  return runBuildAudit(options);
}
