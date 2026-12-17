export interface ParsedMetaTag {
  name?: string;
  property?: string;
  content: string;
}

export interface ParsedLinkTag {
  rel: string;
  href: string;
  as?: string;
  hreflang?: string;
  sizes?: string;
}

export interface ParsedImageTag {
  src: string;
  alt?: string;
  hasAlt: boolean;
  width?: number;
  height?: number;
  loading?: string;
  fetchpriority?: string;
  srcset?: string;
}

export interface ParsedScriptTag {
  src?: string;
  type?: string;
  defer: boolean;
  async: boolean;
  inHead: boolean;
  content: string;
}

export interface ParsedHeading {
  level: number;
  text: string;
}

export interface ParsedHtmlDocument {
  htmlBytes: number;
  lang?: string;
  title?: string;
  metas: ParsedMetaTag[];
  links: ParsedLinkTag[];
  scripts: ParsedScriptTag[];
  jsonLdScripts: string[];
  inlineStyleBytes: number;
  inlineBase64Bytes: number;
  headings: ParsedHeading[];
  images: ParsedImageTag[];
  mediaWithoutDimensions: number;
  anchorHrefs: string[];
  hasMainLandmark: boolean;
  hasListsOrTablesOrFaq: boolean;
  hasEmptyAppRoot: boolean;
  domNodeCount: number;
  wordCount: number;
  visibleText: string;
}

export function parseHtmlDocument(html: string): ParsedHtmlDocument {
  const htmlBytes = Buffer.byteLength(html, 'utf8');
  const headMatch = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
  const headHtml = headMatch?.[1] ?? '';

  const htmlTagMatch = html.match(/<html\b([^>]*)>/i);
  const htmlAttrs = parseAttributes(htmlTagMatch?.[1] ?? '');
  const lang = htmlAttrs.lang?.trim() || undefined;

  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeBasicEntities(stripTags(titleMatch[1] ?? '').trim()) : undefined;

  const metas: ParsedMetaTag[] = [];
  for (const match of html.matchAll(/<meta\b([^>]*)>/gi)) {
    const attrs = parseAttributes(match[1] ?? '');
    if (attrs.name || attrs.property) {
      metas.push({
        ...(attrs.name ? { name: attrs.name.toLowerCase() } : {}),
        ...(attrs.property ? { property: attrs.property.toLowerCase() } : {}),
        content: decodeBasicEntities(attrs.content ?? ''),
      });
    }
  }

  const links: ParsedLinkTag[] = [];
  for (const match of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = parseAttributes(match[1] ?? '');
    if (attrs.rel) {
      links.push({
        rel: attrs.rel.toLowerCase(),
        href: decodeBasicEntities(attrs.href ?? ''),
        ...(attrs.as ? { as: attrs.as.toLowerCase() } : {}),
        ...(attrs.hreflang ? { hreflang: attrs.hreflang } : {}),
        ...(attrs.sizes ? { sizes: attrs.sizes } : {}),
      });
    }
  }

  const scripts: ParsedScriptTag[] = [];
  const jsonLdScripts: string[] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const rawTag = match[0];
    const attrs = parseAttributes(match[1] ?? '');
    const content = match[2] ?? '';
    const type = attrs.type?.toLowerCase();
    const inHead = headHtml.length > 0 && headHtml.includes(rawTag);
    scripts.push({
      ...(attrs.src ? { src: decodeBasicEntities(attrs.src) } : {}),
      ...(type ? { type } : {}),
      defer: 'defer' in attrs,
      async: 'async' in attrs,
      inHead,
      content,
    });
    if (type === 'application/ld+json') {
      jsonLdScripts.push(content);
    }
  }

  let inlineStyleBytes = 0;
  for (const match of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    inlineStyleBytes += Buffer.byteLength(match[1] ?? '', 'utf8');
  }

  let inlineBase64Bytes = 0;
  for (const match of html.matchAll(/data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)/gi)) {
    inlineBase64Bytes += Math.floor(((match[1]?.length ?? 0) * 3) / 4);
  }

  const headings: ParsedHeading[] = [];
  for (const match of html.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) {
    const level = Number(match[1]);
    const text = decodeBasicEntities(stripTags(match[2] ?? '').replace(/\s+/g, ' ').trim());
    headings.push({ level, text });
  }

  const images: ParsedImageTag[] = [];
  for (const match of html.matchAll(/<img\b([^>]*)>/gi)) {
    const attrs = parseAttributes(match[1] ?? '');
    const src = decodeBasicEntities(attrs.src ?? '');
    const hasAlt = 'alt' in attrs;
    const width = parsePositiveInt(attrs.width);
    const height = parsePositiveInt(attrs.height);
    images.push({
      src,
      ...(hasAlt ? { alt: decodeBasicEntities(attrs.alt ?? '') } : {}),
      hasAlt,
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
      ...(attrs.loading ? { loading: attrs.loading.toLowerCase() } : {}),
      ...(attrs.fetchpriority ? { fetchpriority: attrs.fetchpriority.toLowerCase() } : {}),
      ...(attrs.srcset ? { srcset: attrs.srcset } : {}),
    });
  }

  let mediaWithoutDimensions = 0;
  for (const match of html.matchAll(/<(video|iframe)\b([^>]*)>/gi)) {
    const attrs = parseAttributes(match[2] ?? '');
    if (!parsePositiveInt(attrs.width) || !parsePositiveInt(attrs.height)) {
      mediaWithoutDimensions += 1;
    }
  }

  const anchorHrefs: string[] = [];
  for (const match of html.matchAll(/<a\b([^>]*)>/gi)) {
    const attrs = parseAttributes(match[1] ?? '');
    if (attrs.href) anchorHrefs.push(decodeBasicEntities(attrs.href));
  }

  const hasMainLandmark = /<main\b/i.test(html);
  const hasListsOrTablesOrFaq = /<(ul|ol|table|details)\b/i.test(html);
  const appRootMatch = html.match(/<app-root\b[^>]*>([\s\S]*?)<\/app-root>/i);
  const hasEmptyAppRoot = Boolean(appRootMatch && stripTags(appRootMatch[1] ?? '').trim().length === 0);

  const domNodeCount = (html.match(/<[a-z][a-z0-9-]*\b/gi) ?? []).length;
  const visibleText = decodeBasicEntities(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  const wordCount = visibleText
    ? visibleText.split(/\s+/).filter((token) => /\p{L}|\p{N}/u.test(token)).length
    : 0;

  return {
    htmlBytes,
    ...(lang ? { lang } : {}),
    ...(title ? { title } : {}),
    metas,
    links,
    scripts,
    jsonLdScripts,
    inlineStyleBytes,
    inlineBase64Bytes,
    headings,
    images,
    mediaWithoutDimensions,
    anchorHrefs,
    hasMainLandmark,
    hasListsOrTablesOrFaq,
    hasEmptyAppRoot,
    domNodeCount,
    wordCount,
    visibleText,
  };
}

export function getMetaContent(
  doc: ParsedHtmlDocument,
  key: string,
  kind: 'name' | 'property',
): string | undefined {
  const lower = key.toLowerCase();
  const found = doc.metas.find((meta) => (kind === 'name' ? meta.name === lower : meta.property === lower));
  return found?.content.trim() || undefined;
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of raw.matchAll(pattern)) {
    const name = match[1]?.toLowerCase();
    if (!name) continue;
    attrs[name] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attrs;
}

function parsePositiveInt(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function stripTags(value: string): string {
  return value.replace(/<[^>]+>/g, ' ');
}

function decodeBasicEntities(value: string): string {
  return value
    .replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>');
}
