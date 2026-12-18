export { defineSeoConfig } from './config.js';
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
export type { NgxSeoConfig } from './types.js';
export type {
  ChangeFrequency,
  RobotsTxtGroup,
  RobotsTxtOptions,
  SitemapOptions,
  SitemapRoute,
  SitemapRouteInput,
  SitemapStylesheetOptions,
} from './sitemap-generation/types.js';

export type { SeoI18n } from './languages.js';
