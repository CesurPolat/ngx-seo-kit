import { basename, resolve } from 'node:path';
import { findConfig, loadConfig, validateConfig } from './cli/config.js';
import { generateSitemap } from './sitemap-generation/index.js';
import { generateRobotsTxt } from './sitemap-generation/robots.js';
import { findDuplicateRoutes } from './sitemap-generation/route-validation.js';
import type { NgxSeoConfig } from './types.js';

export type SeoDiagnosticSeverity = 'error' | 'warning';

export interface SeoDiagnostic {
  severity: SeoDiagnosticSeverity;
  code: string;
  message: string;
  path?: string;
  hint?: string;
}

export interface SeoCheckOptions {
  cwd?: string;
  config?: string;
  output?: string;
  strict?: boolean;
}

export interface SeoCheckReport {
  passed: boolean;
  strict: boolean;
  configPath?: string;
  routeCount: number;
  errors: string[];
  warnings: string[];
  diagnostics: SeoDiagnostic[];
}

export async function runSeoCheck(options: SeoCheckOptions = {}): Promise<SeoCheckReport> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const strict = Boolean(options.strict);
  const diagnostics: SeoDiagnostic[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  const addDiagnostic = (diagnostic: SeoDiagnostic): void => {
    diagnostics.push(diagnostic);
    if (diagnostic.severity === 'error') errors.push(diagnostic.message);
    else warnings.push(diagnostic.message);
  };

  const configPath = options.config
    ? resolve(cwd, options.config)
    : await findConfig(cwd);

  if (!configPath) {
    addDiagnostic({
      severity: 'error',
      code: 'CONFIG_MISSING',
      message: 'SEO config not found. Create seo.config.ts or pass --config.',
      hint: 'Run "npx ngx-seo-kit init" to create a configuration file.',
    });
    return { passed: false, strict, routeCount: 0, errors, warnings, diagnostics };
  }

  let config: NgxSeoConfig;
  try {
    config = (await loadConfig(configPath)) as NgxSeoConfig;
    validateConfig(config, configPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const isJsonLd = message.startsWith('metadata.jsonLd');
    addDiagnostic({
      severity: 'error',
      code: isJsonLd ? 'JSON_LD_INVALID' : 'CONFIG_INVALID',
      message,
      path: isJsonLd ? 'metadata.jsonLd' : configPath,
    });
    return { passed: false, strict, configPath, routeCount: 0, errors, warnings, diagnostics };
  }

  checkSiteUrl(config.siteUrl, addDiagnostic);
  if (config.metadata?.i18n) {
    try {
      const { catalogs } = await import('./cli/i18n.js');
      const { missing } = await catalogs(cwd, config.metadata.i18n);
      for (const key of missing) addDiagnostic({ severity: 'error', code: 'I18N_MISSING', message: 'Missing translation ' + key, path: 'i18n' });
    } catch (error) {
      addDiagnostic({ severity: 'error', code: 'I18N_INVALID', message: String(error), path: 'i18n' });
    }
  }

  const routes = config.sitemap.routes;
  const routeCount = routes.length;

  if (routeCount === 0) {
    addDiagnostic({
      severity: 'error',
      code: 'ROUTES_EMPTY',
      message: 'sitemap.routes must contain at least one route.',
      path: 'sitemap.routes',
      hint: 'Add explicit routes or generate them via route discovery.',
    });
  } else {
    try {
      const duplicates = findDuplicateRoutes(routes);
      if (duplicates.length > 0) {
        addDiagnostic({
          severity: 'error',
          code: 'DUPLICATE_ROUTES',
          message: `Duplicate sitemap routes: ${duplicates.join(', ')}.`,
          path: 'sitemap.routes',
          hint: 'Remove duplicate path entries so sitemap output stays deterministic.',
        });
      }
    } catch (error) {
      addDiagnostic({
        severity: 'error',
        code: 'SITEMAP_GENERATION_FAILED',
        message: error instanceof Error ? error.message : String(error),
        path: 'sitemap.routes',
      });
    }
  }

  const sitemapOutput = options.output ?? config.sitemap.output ?? 'public/sitemap.xml';
  if (!sitemapOutput.toLowerCase().endsWith('.xml')) {
    addDiagnostic({
      severity: 'warning',
      code: 'INVALID_OUTPUT_PATH',
      message: `Sitemap output "${sitemapOutput}" does not end with .xml.`,
      path: 'sitemap.output',
      hint: 'Use a .xml filename such as "public/sitemap.xml".',
    });
  }

  if (routeCount > 0) {
    try {
      const stylesheetHref =
        typeof config.sitemap.stylesheet === 'object' && config.sitemap.stylesheet !== null
          ? config.sitemap.stylesheet.href
          : undefined;
      const xml = generateSitemap({
      ...(config.metadata?.i18n ? { i18n: config.metadata.i18n } : {}),
        siteUrl: config.siteUrl,
        routes,
        ...(config.sitemap.exclude ? { exclude: config.sitemap.exclude } : {}),
        ...(stylesheetHref ? { stylesheet: stylesheetHref } : {}),
      });
      const locCount = (xml.match(/<loc>/g) ?? []).length;
      if (locCount === 0) {
        addDiagnostic({
          severity: 'warning',
          code: 'ROUTES_ALL_EXCLUDED',
          message: 'All configured sitemap routes were excluded by sitemap.exclude.',
          path: 'sitemap.exclude',
          hint: 'Review exclude patterns so indexable routes remain in sitemap.xml.',
        });
      }
    } catch (error) {
      addDiagnostic({
        severity: 'error',
        code: 'SITEMAP_GENERATION_FAILED',
        message: error instanceof Error ? error.message : String(error),
        path: 'sitemap',
      });
    }
  }

  checkRobots(config, sitemapOutput, addDiagnostic);
  checkMetadata(config, addDiagnostic);

  if (strict && warnings.length > 0) {
    for (const warning of warnings) {
      errors.push(`Strict mode: ${warning}`);
    }
  }

  return {
    passed: errors.length === 0,
    strict,
    configPath,
    routeCount,
    errors,
    warnings,
    diagnostics,
  };
}

function checkSiteUrl(siteUrl: string, addDiagnostic: (d: SeoDiagnostic) => void): void {
  const url = new URL(siteUrl);
  if (url.protocol !== 'https:') {
    addDiagnostic({
      severity: 'warning',
      code: 'SITE_URL_NOT_HTTPS',
      message: `siteUrl "${siteUrl}" uses ${url.protocol} instead of https:.`,
      path: 'siteUrl',
      hint: 'Use an https:// production origin for canonical links and sitemaps.',
    });
  }
  const hostname = url.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0' ||
    hostname === '::1' ||
    hostname === '[::1]' ||
    hostname.endsWith('.local')
  ) {
    addDiagnostic({
      severity: 'warning',
      code: 'SITE_URL_LOCALHOST',
      message: `siteUrl "${siteUrl}" points to a local development host.`,
      path: 'siteUrl',
      hint: 'Replace localhost with your public production domain before deploying.',
    });
  }
}

function checkRobots(
  config: NgxSeoConfig,
  sitemapOutput: string,
  addDiagnostic: (d: SeoDiagnostic) => void,
): void {
  if (config.robots === false) {
    addDiagnostic({
      severity: 'warning',
      code: 'ROBOTS_DISABLED',
      message: 'robots.txt generation is disabled (robots: false).',
      path: 'robots',
      hint: 'Enable robots.txt or ensure your hosting layer serves a valid robots.txt with a Sitemap directive.',
    });
    return;
  }

  const robots = config.robots ?? {};
  if (robots.output && !robots.output.toLowerCase().endsWith('.txt')) {
    addDiagnostic({
      severity: 'warning',
      code: 'INVALID_OUTPUT_PATH',
      message: `robots.output "${robots.output}" does not end with .txt.`,
      path: 'robots.output',
      hint: 'Use a .txt filename such as "public/robots.txt".',
    });
  }

  try {
    generateRobotsTxt({
      siteUrl: config.siteUrl,
      ...(robots.groups ? { groups: robots.groups } : {}),
      ...(robots.sitemap !== undefined
        ? { sitemap: robots.sitemap }
        : { sitemap: `/${basename(sitemapOutput)}` }),
    });
  } catch (error) {
    addDiagnostic({
      severity: 'error',
      code: 'ROBOTS_GENERATION_FAILED',
      message: error instanceof Error ? error.message : String(error),
      path: 'robots',
    });
    return;
  }

  if (robots.groups) {
    const blocksAll = robots.groups.some((group) => {
      const agents = Array.isArray(group.userAgent) ? group.userAgent : [group.userAgent];
      const hasWildcard = agents.some((agent) => agent.trim() === '*');
      if (!hasWildcard || !group.disallow) return false;
      const disallows = Array.isArray(group.disallow) ? group.disallow : [group.disallow];
      return disallows.some((rule) => rule.trim() === '/');
    });
    if (blocksAll) {
      addDiagnostic({
        severity: 'warning',
        code: 'ROBOTS_DISALLOW_ALL',
        message: 'robots.groups blocks all crawlers with "User-agent: *" and "Disallow: /".',
        path: 'robots.groups',
        hint: 'Remove "Disallow: /" if this site should be indexed in production.',
      });
    }
  }
}

function checkMetadata(
  config: NgxSeoConfig,
  addDiagnostic: (d: SeoDiagnostic) => void,
): void {
  if (!config.metadata) {
    addDiagnostic({
      severity: 'warning',
      code: 'METADATA_MISSING',
      message: 'Global metadata is not configured in seo.config.ts.',
      path: 'metadata',
      hint: 'Add metadata.title, metadata.description and metadata.image for consistent OG/Twitter tags.',
    });
    return;
  }

  if (!config.metadata.description) {
    addDiagnostic({
      severity: 'warning',
      code: 'METADATA_DESCRIPTION_MISSING',
      message: 'metadata.description is not configured.',
      path: 'metadata.description',
      hint: 'Add a default meta description fallback for routes.',
    });
  }

  if (!config.metadata.image) {
    addDiagnostic({
      severity: 'warning',
      code: 'METADATA_IMAGE_MISSING',
      message: 'metadata.image is not configured.',
      path: 'metadata.image',
      hint: 'Add an absolute https:// social preview image URL for Open Graph and Twitter cards.',
    });
  }
}
