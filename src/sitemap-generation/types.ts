export const CHANGE_FREQUENCIES = [
  'always',
  'hourly',
  'daily',
  'weekly',
  'monthly',
  'yearly',
  'never',
] as const;

export type ChangeFrequency = (typeof CHANGE_FREQUENCIES)[number];

export interface SitemapRoute {
  path: string;
  lastmod?: string | Date;
  changefreq?: ChangeFrequency;
  priority?: number;
}

export type SitemapRouteInput = string | SitemapRoute;

export interface SitemapOptions {
  routes: SitemapRouteInput[];
  stylesheet?: boolean | SitemapStylesheetOptions;
  exclude?: string[];
  output?: string;
  /** Maximum URLs per sitemap file before splitting into a sitemap index (default: 50000). */
  maxUrlsPerSitemap?: number;
}

export interface SitemapStylesheetOptions {
  /** Browser-facing URL in the XML instruction. Defaults to `sitemap.xsl`. */
  href?: string;
  /** File destination. Defaults to the sitemap output with an `.xsl` extension. */
  output?: string;
  /** Heading and document title shown by browsers. */
  title?: string;
}

export interface GenerateSitemapOptions {
  i18n?: import('../languages.js').SeoI18n;
  siteUrl: string;
  routes: SitemapRouteInput[];
  exclude?: string[];
  stylesheet?: string;
}

export interface GenerateSitemapIndexEntry {
  loc: string;
  lastmod?: string | Date;
}

export interface GenerateSitemapIndexOptions {
  sitemaps: ReadonlyArray<string | GenerateSitemapIndexEntry>;
  stylesheet?: string;
}

export interface WriteSitemapOptions extends Omit<GenerateSitemapOptions, 'stylesheet'> {
  output: string;
  stylesheet?: boolean | SitemapStylesheetOptions;
  maxUrlsPerSitemap?: number;
}

export interface WriteSitemapResult {
  output: string;
  urlCount: number;
  stylesheetOutput?: string;
  chunkOutputs?: string[];
}

export interface RobotsTxtGroup {
  /** One or more crawler names, for example `*` or `Googlebot`. */
  userAgent: string | string[];
  allow?: string[];
  disallow?: string[];
  crawlDelay?: number;
}

export interface GenerateRobotsTxtOptions {
  siteUrl: string;
  /** Crawler-specific rules. Defaults to allowing every crawler. */
  groups?: RobotsTxtGroup[];
  /** Sitemap paths or absolute URLs. Defaults to `/sitemap.xml`; `false` omits them. */
  sitemap?: string | string[] | false;
}

export interface RobotsTxtOptions
  extends Omit<GenerateRobotsTxtOptions, 'siteUrl'> {
  /** File destination. Defaults to `robots.txt` beside the sitemap output. */
  output?: string;
}

export interface WriteRobotsTxtOptions extends GenerateRobotsTxtOptions {
  output: string;
}

export interface WriteRobotsTxtResult {
  output: string;
  sitemapCount: number;
}
