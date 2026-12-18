export { defineSeoConfig } from './config.js';
export { runSeoBuild } from './seo-build.js';
export type { SeoBuildOptions, SeoBuildReport } from './seo-build.js';
export { runSeoCheck } from './seo-check.js';
export type {
  SeoCheckOptions,
  SeoCheckReport,
  SeoDiagnostic,
  SeoDiagnosticSeverity,
} from './seo-check.js';
export {
  analyzeRobotsTxt,
  buildDriftSnapshot,
  buildIndexNowPayload,
  compareDriftBaseline,
  formatAuditReport,
  inspectImageFile,
  parseHtmlDocument,
  parseImageDimensions,
  parsePsiPayload,
  runLocalLighthouse,
  runPageSpeedInsights,
  runSeoAudit,
  saveDriftBaseline,
  submitIndexNow,
} from './audit/index.js';
export type {
  AuditAssetSummary,
  AuditCategoryId,
  AuditCategoryResult,
  AuditEvidence,
  AuditFinding,
  AuditGrade,
  AuditMode,
  AuditOptions,
  AuditPriorityBand,
  AuditReport,
  AuditSeverity,
  CrawlerStatus,
  CrUxFieldMetrics,
  ExternalPerformanceResult,
  ImageDimensionInfo,
  IndexNowOptions,
  IndexNowPayload,
  IndexNowResult,
  InspectedImage,
  LabPerformanceMetrics,
  RobotsAnalysis,
  SeoDriftComparison,
  SeoDriftDiffItem,
  SeoDriftSnapshot,
} from './audit/index.js';
export {
  callMcpTool,
  confinePath,
  handleMcpRequest,
  MCP_RESOURCE_DEFINITIONS,
  MCP_TOOL_DEFINITIONS,
  readMcpResource,
  startMcpStdioServer,
} from './mcp/index.js';
export type {
  JsonRpcErrorResponse,
  JsonRpcRequest,
  JsonRpcResponse,
  JsonRpcSuccessResponse,
  McpResourceDefinition,
  McpServerOptions,
  McpToolCallResult,
  McpToolDefinition,
} from './mcp/index.js';
export { getProjectStatus } from './project-status/index.js';
export type { AngularProjectStatus, AngularRenderingMode } from './project-status/index.js';
export {
  generateGoogleTagSnippet,
  installGoogleTag,
  normalizeGoogleTagId,
} from './analytics/google-tag.js';
export type {
  InstallGoogleTagOptions,
  InstallGoogleTagResult,
} from './analytics/google-tag.js';
export {
  generateSocialMetadataSnippet,
  installSocialMetadata,
} from './metadata/social-metadata.js';
export {
  createArticleJsonLd,
  createBreadcrumbListJsonLd,
  createOrganizationJsonLd,
  createLocalBusinessJsonLd,
  createProductJsonLd,
  createSoftwareApplicationJsonLd,
  createWebSiteJsonLd,
  generateJsonLdScripts,
  normalizeJsonLd,
  serializeJsonLd,
  toSchemaOrgJsonLd,
  validateJsonLd,
} from './metadata/json-ld.js';
export { normalizeRobots, resolveSeoMetadata } from './metadata/resolve.js';
export type {
  AggregateRatingJsonLd,
  ArticleJsonLd,
  ArticleJsonLdType,
  BreadcrumbItemJsonLd,
  BreadcrumbListJsonLd,
  JsonLdAuthor,
  JsonLdBrand,
  JsonLdOffer,
  JsonLdOrganizationRef,
  JsonLdPerson,
  OfferAvailability,
  OrganizationJsonLd,
  LocalBusinessJsonLd,
  ProductJsonLd,
  ResolvedSeoMetadata,
  RobotsDirective,
  RobotsValue,
  SeoMetadata,
  SeoRouteData,
  SoftwareApplicationJsonLd,
  SoftwareApplicationJsonLdType,
  TwitterCard,
  TypedJsonLd,
  WebSiteJsonLd,
} from './metadata/types.js';
export type {
  InstallSocialMetadataOptions,
  InstallSocialMetadataResult,
  SocialMetadataOptions,
} from './metadata/social-metadata.js';
export {
  discoverRoutes,
  routesToPaths,
} from './route-discovery/index.js';
export { generateRobotsTxt, writeRobotsTxt } from './sitemap-generation/robots.js';
export {
  DEFAULT_MAX_URLS_PER_SITEMAP,
  generateSitemap,
  generateSitemapIndex,
  generateSitemapStylesheet,
  writeSitemap,
} from './sitemap-generation/index.js';
export {
  installAngularBuildHook,
  runAngularSeoBuilder,
} from './angular-builder.js';
export type {
  AngularBuilderContext,
  AngularBuilderLogger,
  AngularBuilderOutput,
  AngularBuilderRun,
  AngularSeoBuilderOptions,
  InstallBuildHookOptions,
  InstallBuildHookResult,
} from './angular-builder.js';
export { CHANGE_FREQUENCIES } from './sitemap-generation/types.js';
export type {
  NgxSeoConfig,
} from './types.js';
export type {
  ChangeFrequency,
  GenerateRobotsTxtOptions,
  GenerateSitemapIndexEntry,
  GenerateSitemapIndexOptions,
  GenerateSitemapOptions,
  RobotsTxtGroup,
  RobotsTxtOptions,
  SitemapOptions,
  SitemapRoute,
  SitemapRouteInput,
  SitemapStylesheetOptions,
  WriteSitemapOptions,
  WriteSitemapResult,
  WriteRobotsTxtOptions,
  WriteRobotsTxtResult,
} from './sitemap-generation/types.js';
export type { DiscoverableRoute } from './route-discovery/types.js';

export type { SeoI18n } from './languages.js';
