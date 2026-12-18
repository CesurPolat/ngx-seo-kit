import { serializeJsonLd } from './json-ld.js';
import { resolveSeoMetadata } from './resolve.js';
import type { ResolvedSeoMetadata, SeoMetadata, SeoRouteData } from './types.js';

export interface SeoTitleAdapter {
  setTitle(title: string): void;
}

export interface SeoMetaAdapter {
  updateTag(
    tag: { name?: string; property?: string; content: string; [key: string]: string | undefined },
    selector?: string,
  ): void;
  removeTag(selector: string): void;
}

export interface SeoDocumentAdapter {
  querySelectorAll?(selector: string): ArrayLike<{ remove(): void }>;
  querySelector(selector: string): { remove(): void } | null;
  head: { appendChild(node: unknown): void };
  createElement(name: string): {
    type?: string;
    textContent?: string;
    setAttribute(name: string, value: string): void;
  };
}

export interface SeoRuntimeDependencies {
  title: SeoTitleAdapter;
  meta: SeoMetaAdapter;
  document: SeoDocumentAdapter;
}

export interface SeoActivatedRouteSnapshot {
  data: Record<string, unknown>;
  firstChild?: SeoActivatedRouteSnapshot | null;
}

export interface SeoRouterAdapter {
  url: string;
  routerState: { root: SeoActivatedRouteSnapshot };
  events: {
    subscribe(listener: (event: { urlAfterRedirects?: string; type?: string }) => void): {
      unsubscribe(): void;
    };
  };
}

export class SeoMetadataRuntime {
  constructor(
    private readonly dependencies: SeoRuntimeDependencies,
    private readonly global: SeoMetadata,
    private readonly siteUrl: string,
  ) {}

  update(routeData: readonly SeoRouteData[], url: string): ResolvedSeoMetadata {
    const metadata = resolveSeoMetadata(this.global, routeData, url, this.siteUrl);
    this.dependencies.title.setTitle(metadata.title);
    this.updateMeta('description', metadata.description);
    this.updateLink('canonical', metadata.canonical);
    const doc = this.dependencies.document;
    for (const node of Array.from(doc.querySelectorAll?.('link[data-ngx-alternate]') ?? [])) node.remove();
    for (const [lang, href] of Object.entries(metadata.alternates ?? {})) {
      const link = doc.createElement('link');
      link.setAttribute('rel', 'alternate');
      link.setAttribute('data-ngx-alternate', '');
      link.setAttribute('hreflang', lang);
      link.setAttribute('href', href);
      doc.head.appendChild(link);
    }
    this.updateMeta('robots', metadata.robots);
    this.updateProperty('og:title', metadata.title);
    this.updateProperty('og:description', metadata.description);
    this.updateProperty('og:url', metadata.canonical);
    this.updateProperty('og:image', metadata.image);
    this.updateProperty('og:type', metadata.ogType ?? 'website');
    this.updateProperty('og:site_name', metadata.siteName);
    this.updateProperty('og:locale', metadata.locale);
    this.updateMeta(
      'twitter:card',
      metadata.twitterCard ?? (metadata.image ? 'summary_large_image' : 'summary'),
    );
    this.updateMeta('twitter:title', metadata.title);
    this.updateMeta('twitter:description', metadata.description);
    this.updateMeta('twitter:image', metadata.image);
    this.updateJsonLd(metadata.jsonLd);
    return metadata;
  }

  private updateMeta(name: string, content: string | undefined): void {
    if (content) this.dependencies.meta.updateTag({ name, content }, `name="${name}"`);
    else this.dependencies.meta.removeTag(`name="${name}"`);
  }

  private updateProperty(property: string, content: string | undefined): void {
    if (content) this.dependencies.meta.updateTag({ property, content }, `property="${property}"`);
    else this.dependencies.meta.removeTag(`property="${property}"`);
  }

  private updateLink(rel: string, href: string): void {
    const existing = this.dependencies.document.querySelector(`link[rel="${rel}"]`);
    if (existing) existing.remove();
    const link = this.dependencies.document.createElement('link');
    link.setAttribute('rel', rel);
    link.setAttribute('href', href);
    this.dependencies.document.head.appendChild(link);
  }

  private updateJsonLd(value: SeoMetadata['jsonLd']): void {
    const current = this.dependencies.document.querySelector('script[data-ngx-seo-kit-json-ld]');
    if (current) current.remove();
    if (!value || (Array.isArray(value) && value.length === 0)) return;
    const script = this.dependencies.document.createElement('script');
    script.type = 'application/ld+json';
    script.setAttribute('data-ngx-seo-kit-json-ld', 'true');
    script.textContent = serializeJsonLd(value, 'metadata.jsonLd');
    this.dependencies.document.head.appendChild(script);
  }
}

/** Connects the runtime metadata updater to an Angular Router-like instance. */
export function connectSeoMetadata(
  router: SeoRouterAdapter,
  runtime: SeoMetadataRuntime,
): { unsubscribe(): void } {
  const update = (url: string): void => {
    const routeData: SeoRouteData[] = [];
    let route: SeoActivatedRouteSnapshot | null | undefined = router.routerState.root;
    while (route) {
      const seo = route.data.seo;
      if (seo && typeof seo === 'object') routeData.push(seo as SeoRouteData);
      route = route.firstChild;
    }
    runtime.update(routeData, url);
  };
  update(router.url);
  return router.events.subscribe((event) => {
    if (event.urlAfterRedirects !== undefined || event.type === 'NavigationEnd') {
      update(event.urlAfterRedirects ?? router.url);
    }
  });
}
