import { runBuildAudit } from './build-audit.js';
import { runLiveAudit } from './live-audit.js';
import type { AuditOptions, AuditReport } from './types.js';

export { formatAuditReport } from './reporter.js';
export { parseHtmlDocument } from './html-parser.js';
export { inspectImageFile, parseImageDimensions } from './image-inspector.js';
export { analyzeRobotsTxt } from './robots-analyzer.js';
export { createFinding, scoreCategories, scoreToGrade } from './scoring.js';
export {
  buildDriftSnapshot,
  compareDriftBaseline,
  DEFAULT_BASELINE_FILE,
  saveDriftBaseline,
  type SeoDriftComparison,
  type SeoDriftDiffItem,
  type SeoDriftSnapshot,
} from './drift.js';
export {
  parsePsiPayload,
  runLocalLighthouse,
  runPageSpeedInsights,
  type CrUxFieldMetrics,
  type ExternalPerformanceResult,
  type LabPerformanceMetrics,
} from './performance-bridge.js';
export {
  buildIndexNowPayload,
  submitIndexNow,
  type IndexNowOptions,
  type IndexNowPayload,
  type IndexNowResult,
} from './indexnow.js';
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
