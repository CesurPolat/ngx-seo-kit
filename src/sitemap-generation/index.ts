import { languageIndex } from '../languages.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { normalizeSiteUrl } from '../site-url.js';
import { escapeXml } from '../utils.js';
import {
  CHANGE_FREQUENCIES,
  type GenerateSitemapIndexOptions,
  type GenerateSitemapOptions,
  type SitemapRoute,
  type SitemapRouteInput,
  type WriteSitemapOptions,
  type WriteSitemapResult,
} from './types.js';

export const DEFAULT_MAX_URLS_PER_SITEMAP = 50_000;

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8"?>';
const URLSET_OPEN = '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';
const URLSET_CLOSE = '</urlset>';
const SITEMAPINDEX_OPEN = '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';
const SITEMAPINDEX_CLOSE = '</sitemapindex>';

export function generateSitemapIndex(options: GenerateSitemapIndexOptions): string {
  const entries = options.sitemaps.map((entry) => {
    const loc = typeof entry === 'string' ? entry : entry.loc;
    const lastmod = typeof entry === 'string' ? undefined : entry.lastmod;
    const lines = ['  <sitemap>', `    <loc>${escapeXml(loc)}</loc>`];
    if (lastmod !== undefined) {
      lines.push(`    <lastmod>${formatLastModified(lastmod)}</lastmod>`);
    }
    lines.push('  </sitemap>');
    return lines.join('\n');
  });

  const stylesheet = options.stylesheet
    ? `<?xml-stylesheet type="text/xsl" href="${escapeXml(options.stylesheet)}"?>`
    : undefined;
  return [XML_HEADER, stylesheet, SITEMAPINDEX_OPEN, ...entries, SITEMAPINDEX_CLOSE, '']
    .filter((line) => line !== undefined)
    .join('\n');
}

export function generateSitemap(options: GenerateSitemapOptions): string {
  const siteUrl = normalizeSiteUrl(options.siteUrl);
  const languages = options.i18n ? languageIndex(options.i18n, options.siteUrl) : undefined;
  const excludedPaths = new Set((options.exclude ?? []).map(normalizePath));
  const uniqueRoutes = new Map<string, SitemapRoute>();

  for (const input of options.routes) {
    const route = normalizeRoute(input);

    if (excludedPaths.has(route.path) || uniqueRoutes.has(route.path)) {
      continue;
    }

    validateRoute(route);
    uniqueRoutes.set(route.path, route);
  }

  const entries = [...uniqueRoutes.values()].map((route) => {
    const lines = ['  <url>', `    <loc>${escapeXml(toAbsoluteUrl(siteUrl, route.path))}</loc>`];
    for (const [lang, href] of Object.entries(languages?.get(route.path)?.alternates ?? {}))
      lines.push('    <xhtml:link rel="alternate" hreflang="' + escapeXml(lang) + '" href="' + escapeXml(href) + '"/>');

    if (route.lastmod !== undefined) {
      lines.push(`    <lastmod>${formatLastModified(route.lastmod)}</lastmod>`);
    }

    if (route.changefreq !== undefined) {
      lines.push(`    <changefreq>${route.changefreq}</changefreq>`);
    }

    if (route.priority !== undefined) {
      lines.push(`    <priority>${formatPriority(route.priority)}</priority>`);
    }

    lines.push('  </url>');
    return lines.join('\n');
  });

  const stylesheet = options.stylesheet
    ? `<?xml-stylesheet type="text/xsl" href="${escapeXml(options.stylesheet)}"?>`
    : undefined;
  return [XML_HEADER, stylesheet, languages ? URLSET_OPEN.replace('>', ' xmlns:xhtml="http://www.w3.org/1999/xhtml">') : URLSET_OPEN, ...entries, URLSET_CLOSE, '']
    .filter((line) => line !== undefined)
    .join('\n');
}

export function generateSitemapStylesheet(title = 'XML Sitemap'): string {
  const safeTitle = escapeXml(title.trim() || 'XML Sitemap');
  return `${XML_HEADER}
<xsl:stylesheet version="1.0"
  xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
  xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9">
  <xsl:output method="html" encoding="UTF-8" indent="yes"/>
  <xsl:template match="/">
    <html lang="en">
      <head>
        <meta charset="UTF-8"/>
        <meta name="viewport" content="width=device-width, initial-scale=1"/>
        <title>${safeTitle}</title>
        <style>
          body{margin:0;background:#f8fafc;color:#0f172a;font:16px/1.5 system-ui,sans-serif}
          main{max-width:1100px;margin:auto;padding:48px 24px}h1{margin:0 0 8px;font-size:2rem}
          p{color:#475569;margin:0 0 28px}table{width:100%;border-collapse:collapse;background:white;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px #0002}
          th,td{padding:14px 16px;text-align:left;border-bottom:1px solid #e2e8f0}th{background:#f1f5f9;font-size:.8rem;text-transform:uppercase;letter-spacing:.05em}
          a{color:#2563eb;text-decoration:none}a:hover{text-decoration:underline}tr:last-child td{border:0}@media(max-width:700px){.optional{display:none}}
        </style>
      </head>
      <body>
        <main>
          <h1>${safeTitle}</h1>
          <p><xsl:value-of select="count(sm:urlset/sm:url)"/> URLs</p>
          <table>
            <thead><tr><th>URL</th><th>Last modified</th><th class="optional">Frequency</th><th class="optional">Priority</th></tr></thead>
            <tbody>
              <xsl:for-each select="sm:urlset/sm:url">
                <tr>
                  <td><a href="{sm:loc}"><xsl:value-of select="sm:loc"/></a></td>
                  <td><xsl:value-of select="sm:lastmod"/></td>
                  <td class="optional"><xsl:value-of select="sm:changefreq"/></td>
                  <td class="optional"><xsl:value-of select="sm:priority"/></td>
                </tr>
              </xsl:for-each>
            </tbody>
          </table>
        </main>
      </body>
    </html>
  </xsl:template>
</xsl:stylesheet>
`;
}

export async function writeSitemap(options: WriteSitemapOptions): Promise<WriteSitemapResult> {
  if (!options.output.trim()) {
    throw new Error('Sitemap output path cannot be empty.');
  }

  const output = resolve(options.output);
  const stylesheetOptions =
    typeof options.stylesheet === 'object' ? options.stylesheet : {};
  const stylesheetOutput = options.stylesheet
    ? resolve(stylesheetOptions.output ?? defaultStylesheetOutput(output))
    : undefined;
  const stylesheetHref = stylesheetOutput
    ? (stylesheetOptions.href ?? basename(stylesheetOutput))
    : undefined;

  const maxUrls = options.maxUrlsPerSitemap ?? DEFAULT_MAX_URLS_PER_SITEMAP;
  if (!Number.isInteger(maxUrls) || maxUrls < 1 || maxUrls > DEFAULT_MAX_URLS_PER_SITEMAP) {
    throw new Error(`maxUrlsPerSitemap must be an integer between 1 and ${DEFAULT_MAX_URLS_PER_SITEMAP}.`);
  }

  const siteUrl = normalizeSiteUrl(options.siteUrl);
  const excludedPaths = new Set((options.exclude ?? []).map(normalizePath));
  const uniqueRoutes: SitemapRoute[] = [];
  const seenPaths = new Set<string>();
  for (const input of options.routes) {
    const route = normalizeRoute(input);
    if (excludedPaths.has(route.path) || seenPaths.has(route.path)) continue;
    validateRoute(route);
    seenPaths.add(route.path);
    uniqueRoutes.push(route);
  }

  await mkdir(dirname(output), { recursive: true });
  let chunkOutputs: string[] | undefined;

  if (uniqueRoutes.length > maxUrls) {
    chunkOutputs = [];
    const baseName = basename(output).replace(/\.xml$/i, '');
    const indexEntries: string[] = [];

    for (let index = 0; index < uniqueRoutes.length; index += maxUrls) {
      const chunkNumber = Math.floor(index / maxUrls) + 1;
      const chunkFileName = `${baseName}-${chunkNumber}.xml`;
      const chunkPath = join(dirname(output), chunkFileName);
      const chunkRoutes = uniqueRoutes.slice(index, index + maxUrls);
      const chunkXml = generateSitemap({
      ...(options.i18n ? { i18n: options.i18n } : {}),
        siteUrl,
        routes: chunkRoutes,
        ...(stylesheetHref ? { stylesheet: stylesheetHref } : {}),
      });
      await writeFile(chunkPath, chunkXml, 'utf8');
      chunkOutputs.push(chunkPath);
      indexEntries.push(toAbsoluteUrl(siteUrl, `/${chunkFileName}`));
    }

    const indexXml = generateSitemapIndex({
      sitemaps: indexEntries,
      ...(stylesheetHref ? { stylesheet: stylesheetHref } : {}),
    });
    await writeFile(output, indexXml, 'utf8');
  } else {
    const xml = generateSitemap({
      ...(options.i18n ? { i18n: options.i18n } : {}),
      siteUrl: options.siteUrl,
      routes: uniqueRoutes,
      ...(stylesheetHref ? { stylesheet: stylesheetHref } : {}),
    });
    await writeFile(output, xml, 'utf8');
  }

  if (stylesheetOutput) {
    await mkdir(dirname(stylesheetOutput), { recursive: true });
    await writeFile(
      stylesheetOutput,
      generateSitemapStylesheet(stylesheetOptions.title),
      'utf8',
    );
  }

  return {
    output,
    urlCount: uniqueRoutes.length,
    ...(stylesheetOutput ? { stylesheetOutput } : {}),
    ...(chunkOutputs ? { chunkOutputs } : {}),
  };
}

function defaultStylesheetOutput(sitemapOutput: string): string {
  return sitemapOutput.toLowerCase().endsWith('.xml')
    ? `${sitemapOutput.slice(0, -4)}.xsl`
    : `${sitemapOutput}.xsl`;
}

function normalizeRoute(input: SitemapRouteInput): SitemapRoute {
  const route = typeof input === 'string' ? { path: input } : { ...input };
  return { ...route, path: normalizePath(route.path) };
}

function normalizePath(value: string): string {
  const trimmed = value.trim();

  if (!trimmed) {
    throw new Error('Sitemap route path cannot be empty.');
  }

  if (/^https?:\/\//i.test(trimmed)) {
    const url = new URL(trimmed);
    return normalizePath(`${url.pathname}${url.search}`);
  }

  const [withoutHash] = trimmed.split('#', 1);
  const path = withoutHash?.startsWith('/') ? withoutHash : `/${withoutHash ?? ''}`;
  const normalized = path.replace(/\/{2,}/g, '/');

  return normalized.length > 1 ? normalized.replace(/\/$/, '') : normalized;
}

function validateRoute(route: SitemapRoute): void {
  if (route.changefreq !== undefined && !CHANGE_FREQUENCIES.includes(route.changefreq)) {
    throw new Error(`Invalid changefreq for route "${route.path}": "${route.changefreq}".`);
  }

  if (route.priority !== undefined) {
    if (!Number.isFinite(route.priority) || route.priority < 0 || route.priority > 1) {
      throw new Error(`Priority for route "${route.path}" must be between 0 and 1.`);
    }
  }

  if (route.lastmod !== undefined) {
    formatLastModified(route.lastmod);
  }
}

function toAbsoluteUrl(siteUrl: string, path: string): string {
  return new URL(path.replace(/^\//, ''), `${siteUrl}/`).toString();
}

function formatLastModified(value: string | Date): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new Error('lastmod contains an invalid Date.');
    }

    return value.toISOString();
  }

  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) {
    throw new Error(`Invalid lastmod value: "${value}".`);
  }

  return value;
}

function formatPriority(value: number): string {
  return Number(value.toFixed(1)).toString();
}

function countUrls(xml: string): number {
  return xml.match(/<url>/g)?.length ?? 0;
}
