export interface SeoI18n {
  provider?: 'none' | 'ngx-translate' | 'transloco' | 'angular-localize';
  /** Workspace-relative directory containing the application translation catalogs. */
  catalogDir?: string;
  defaultLocale: string;
  locales: string[];
  pages: Record<string, Record<string, string>>;
  catalogs?: Record<string, Record<string, string>>;
}

export function languageIndex(config: SeoI18n, site: string, routes?: Set<string>) {
  if (new URL(site).pathname !== '/') throw Error('i18n requires a site origin without a base path');
  const { locales, defaultLocale, pages } = config;
  if (!locales.includes(defaultLocale) || new Set(locales).size !== locales.length ||
      locales.some(l => !/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(l) || Intl.getCanonicalLocales(l)[0] !== l))
    throw Error('Invalid or duplicate i18n locale');
  const index = new Map<string, { locale: string; alternates: Record<string,string>; page: string }>();
  for (const [page, group] of Object.entries(pages)) {
    const alternates: Record<string,string> = {};
    if (Object.keys(group).length !== locales.length) throw Error('Invalid hreflang group ' + page);
    for (const locale of locales) {
      const path = group[locale];
      if (!path || (path.length > 1 && path.endsWith('/')) || path.includes('//') || !/^\/(?!\/)/.test(path) || /[?#\\]/.test(path) || new URL(path, site).pathname !== path ||
          index.has(path) || (routes && !routes.has(path))) throw Error('Missing or conflicting reciprocal hreflang: ' + page + '/' + locale);
      alternates[locale] = new URL(path, site).href;
      index.set(path, {locale, alternates, page});
    }
    alternates['x-default'] = alternates[defaultLocale]!;
  }
  return index;
}
