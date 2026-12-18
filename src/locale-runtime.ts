import type { SeoI18n } from './languages.js';
import type { SeoMetadata } from './metadata/types.js';

const RTL_LANGS = new Set(['ar', 'dv', 'fa', 'he', 'iw', 'ps', 'sd', 'ug', 'ur', 'yi']);

export interface NgxSeoLocaleMeta {
  code: string;
  segment?: string;
  label?: string;
  menuLabel?: string;
  dir?: 'ltr' | 'rtl';
}

export interface NgxSeoLocaleLink {
  code: string;
  segment: string;
  label: string;
  menuLabel: string;
  dir: 'ltr' | 'rtl';
  href: string;
  active: boolean;
}

export interface NgxSeoLocaleApplyContext {
  locale: string;
  defaultLocale: string;
  catalog: Record<string, unknown>;
  fallbackCatalog: Record<string, unknown>;
}

export interface NgxSeoLocaleOptions {
  locales?: readonly NgxSeoLocaleMeta[];
  loadCatalog?: (locale: string) => Promise<Record<string, unknown>> | Record<string, unknown>;
  applyTranslations?: (context: NgxSeoLocaleApplyContext) => Promise<void> | void;
}

export interface SeoLocaleDocumentAdapter {
  location?: { pathname?: string };
  documentElement: { lang: string; dir: string };
}

export function isRtlLocale(code: string): boolean {
  const [base = '', script = ''] = code.toLowerCase().split('-');
  return RTL_LANGS.has(base) || script === 'arab' || script === 'hebr';
}

function normalizePathname(pathname: string | undefined): string {
  const clean = (pathname || '/').split(/[?#]/)[0] || '/';
  if (clean.length > 1 && clean.endsWith('/')) return clean.slice(0, -1);
  return clean.startsWith('/') ? clean : '/' + clean;
}

function defaultDisplayLabel(code: string): string {
  try {
    const names = new Intl.DisplayNames([code], { type: 'language' });
    const base = code.split('-')[0] || code;
    return names.of(code) ?? names.of(base) ?? code;
  } catch {
    return code;
  }
}

function inferSegment(code: string, i18n: SeoI18n | undefined): string {
  if (i18n) {
    if (code === i18n.defaultLocale) {
      const home = i18n.pages.home?.[code] ?? Object.values(i18n.pages)[0]?.[code];
      if (home === '/') return '';
    }
    for (const group of Object.values(i18n.pages)) {
      const path = group[code];
      if (!path || path === '/') continue;
      const first = path.split('/').filter(Boolean)[0];
      if (first) return first;
    }
  }
  return code === i18n?.defaultLocale ? '' : (code.split('-')[0] || code).toLowerCase();
}

function flattenSeoEntries(
  source: Record<string, unknown>,
  prefix = '',
  target: Record<string, string> = {},
): Record<string, string> {
  for (const [key, value] of Object.entries(source)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      if (full.startsWith('seo.')) target[full] = value;
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenSeoEntries(value as Record<string, unknown>, full, target);
    }
  }
  return target;
}

export class SeoLocaleRuntime {
  readonly locales: readonly Omit<NgxSeoLocaleLink, 'href' | 'active'>[];
  readonly defaultLocale: NgxSeoLocaleLink;
  readonly active: NgxSeoLocaleLink;
  readonly links: readonly NgxSeoLocaleLink[];

  constructor(
    private readonly document: SeoLocaleDocumentAdapter,
    private readonly metadata: SeoMetadata,
    private readonly options: NgxSeoLocaleOptions = {},
  ) {
    const i18n = metadata.i18n;
    const overrides = new Map((options.locales ?? []).map((item) => [item.code, item]));
    const codes = i18n?.locales.length
      ? i18n.locales
      : (options.locales ?? []).map((item) => item.code);

    if (codes.length === 0) {
      throw new Error('provideNgxSeoLocale requires metadata.i18n.locales or options.locales.');
    }

    const defaultCode = i18n?.defaultLocale ?? codes[0]!;
    this.locales = codes.map((code) => {
      const meta = overrides.get(code);
      return {
        code,
        segment: meta?.segment ?? inferSegment(code, i18n),
        label: meta?.label ?? defaultDisplayLabel(code),
        menuLabel: meta?.menuLabel ?? 'Language',
        dir: meta?.dir ?? (isRtlLocale(code) ? 'rtl' : 'ltr'),
      };
    });

    const pathname = normalizePathname(document.location?.pathname);
    const activeCode = this.detectLocaleCode(pathname, defaultCode);
    this.links = this.alternateLinks(pathname, activeCode);
    this.active = this.links.find((item) => item.code === activeCode) ?? this.links[0]!;
    this.defaultLocale = this.links.find((item) => item.code === defaultCode) ?? this.links[0]!;
  }

  alternatePath(targetLocale: string, pathname?: string): string {
    const current = normalizePathname(pathname ?? this.document.location?.pathname);
    const pages = this.metadata.i18n?.pages;
    if (pages) {
      for (const group of Object.values(pages)) {
        if (Object.values(group).includes(current) && group[targetLocale]) {
          return group[targetLocale]!;
        }
      }
    }
    const target = this.locales.find((item) => item.code === targetLocale);
    if (!target) return '/';
    return target.segment ? '/' + target.segment : '/';
  }

  alternateLinks(pathname?: string, activeCode?: string): readonly NgxSeoLocaleLink[] {
    const current = normalizePathname(pathname ?? this.document.location?.pathname);
    const resolvedActive = activeCode ?? this.detectLocaleCode(current, this.defaultLocale?.code ?? this.locales[0]!.code);
    return this.locales.map((item) => ({
      ...item,
      href: this.alternatePath(item.code, current),
      active: item.code === resolvedActive,
    }));
  }

  async initialize(runApply?: (context: NgxSeoLocaleApplyContext) => Promise<void> | void): Promise<void> {
    this.document.documentElement.lang = this.active.code;
    this.document.documentElement.dir = this.active.dir;

    if (!this.options.loadCatalog) return;

    const fallbackRequest = Promise.resolve(this.options.loadCatalog(this.defaultLocale.code));
    const activeRequest =
      this.active.code === this.defaultLocale.code
        ? fallbackRequest
        : Promise.resolve(this.options.loadCatalog(this.active.code));
    const [fallbackCatalog, catalog] = await Promise.all([fallbackRequest, activeRequest]);

    if (this.metadata.i18n) {
      this.metadata.i18n.catalogs ??= {};
      const seoEntries = flattenSeoEntries(catalog);
      if (Object.keys(seoEntries).length > 0) {
        this.metadata.i18n.catalogs[this.active.code] = {
          ...this.metadata.i18n.catalogs[this.active.code],
          ...seoEntries,
        };
      }
    }

    const apply = runApply ?? this.options.applyTranslations;
    if (apply) {
      await apply({
        locale: this.active.code,
        defaultLocale: this.defaultLocale.code,
        catalog,
        fallbackCatalog,
      });
    }
  }

  private detectLocaleCode(pathname: string, defaultCode: string): string {
    const pages = this.metadata.i18n?.pages;
    if (pages) {
      for (const group of Object.values(pages)) {
        for (const [code, path] of Object.entries(group)) {
          if (path === pathname) return code;
        }
      }
    }
    const firstSegment = pathname.split('/').filter(Boolean)[0] ?? '';
    const bySegment = this.locales.find((item) => item.segment === firstSegment);
    return bySegment?.code ?? defaultCode;
  }
}
