import { DOCUMENT } from '@angular/common';
import {
  APP_INITIALIZER,
  DestroyRef,
  ENVIRONMENT_INITIALIZER,
  EnvironmentInjector,
  EnvironmentProviders,
  InjectionToken,
  inject,
  makeEnvironmentProviders,
  runInInjectionContext,
} from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { Router } from '@angular/router';
import {
  SeoLocaleRuntime,
  isRtlLocale,
  type NgxSeoLocaleApplyContext,
  type NgxSeoLocaleLink,
  type NgxSeoLocaleMeta,
  type NgxSeoLocaleOptions,
  type SeoLocaleDocumentAdapter,
} from './locale-runtime.js';
import {
  SeoMetadataRuntime,
  connectSeoMetadata,
  type SeoDocumentAdapter,
  type SeoRouterAdapter,
} from './metadata/runtime.js';
import type { SeoMetadata } from './metadata/types.js';
import type { NgxSeoConfig } from './types.js';

export {
  SeoMetadataRuntime,
  connectSeoMetadata,
  type SeoActivatedRouteSnapshot,
  type SeoDocumentAdapter,
  type SeoMetaAdapter,
  type SeoRouterAdapter,
  type SeoRuntimeDependencies,
  type SeoTitleAdapter,
} from './metadata/runtime.js';

export {
  SeoLocaleRuntime,
  isRtlLocale,
  type NgxSeoLocaleApplyContext,
  type NgxSeoLocaleLink,
  type NgxSeoLocaleMeta,
  type NgxSeoLocaleOptions,
  type SeoLocaleDocumentAdapter,
} from './locale-runtime.js';

export interface NgxSeoRuntimeConfig {
  siteUrl: string;
  metadata: SeoMetadata;
}

export type NgxSeoProviderConfig = NgxSeoRuntimeConfig | Pick<NgxSeoConfig, 'siteUrl' | 'metadata'>;

export const NGX_SEO_CONFIG = new InjectionToken<NgxSeoRuntimeConfig>('NGX_SEO_CONFIG');
export const NGX_SEO_LOCALE_OPTIONS = new InjectionToken<NgxSeoLocaleOptions>('NGX_SEO_LOCALE_OPTIONS');

function cloneRuntimeConfig(config: NgxSeoRuntimeConfig): NgxSeoRuntimeConfig {
  const i18n = config.metadata.i18n;
  return {
    siteUrl: config.siteUrl,
    metadata: {
      ...config.metadata,
      ...(i18n
        ? {
            i18n: {
              ...i18n,
              catalogs: i18n.catalogs
                ? Object.fromEntries(
                    Object.entries(i18n.catalogs).map(([locale, entries]) => [locale, { ...entries }]),
                  )
                : {},
            },
          }
        : {}),
    },
  };
}

export class NgxSeoService {
  private readonly subscription: { unsubscribe(): void };

  constructor() {
    const router = inject(Router) as unknown as SeoRouterAdapter;
    const config = inject<NgxSeoRuntimeConfig>(NGX_SEO_CONFIG);
    const runtime = new SeoMetadataRuntime(
      {
        title: inject(Title),
        meta: inject(Meta),
        document: inject(DOCUMENT) as unknown as SeoDocumentAdapter,
      },
      config.metadata,
      config.siteUrl,
    );
    this.subscription = connectSeoMetadata(router, runtime);
  }

  ngOnDestroy(): void {
    this.subscription.unsubscribe();
  }
}

export class NgxSeoLocaleService {
  private readonly runtime: SeoLocaleRuntime;
  private readonly injector: EnvironmentInjector;
  private readonly options: NgxSeoLocaleOptions;

  constructor() {
    const document = inject(DOCUMENT) as unknown as SeoLocaleDocumentAdapter;
    const config = inject<NgxSeoRuntimeConfig>(NGX_SEO_CONFIG);
    this.options = inject<NgxSeoLocaleOptions>(NGX_SEO_LOCALE_OPTIONS);
    this.injector = inject(EnvironmentInjector);
    this.runtime = new SeoLocaleRuntime(document, config.metadata, this.options);
  }

  get active(): NgxSeoLocaleLink {
    return this.runtime.active;
  }

  get defaultLocale(): NgxSeoLocaleLink {
    return this.runtime.defaultLocale;
  }

  get links(): readonly NgxSeoLocaleLink[] {
    return this.runtime.links;
  }

  alternatePath(targetLocale: string, pathname?: string): string {
    return this.runtime.alternatePath(targetLocale, pathname);
  }

  alternateLinks(pathname?: string): readonly NgxSeoLocaleLink[] {
    return this.runtime.alternateLinks(pathname);
  }

  initialize(): Promise<void> {
    const apply = this.options.applyTranslations;
    return this.runtime.initialize(
      apply
        ? (context) => runInInjectionContext(this.injector, () => apply(context))
        : undefined,
    );
  }
}

export function provideNgxSeo(config: NgxSeoProviderConfig): EnvironmentProviders {
  const runtimeConfig: NgxSeoRuntimeConfig = {
    siteUrl: config.siteUrl,
    metadata:
      config.metadata ??
      (() => {
        throw new Error('ngx-seo-kit requires metadata in seo.config.ts before provideNgxSeo().');
      })(),
  };
  return makeEnvironmentProviders([
    {
      provide: NGX_SEO_CONFIG,
      useFactory: () => cloneRuntimeConfig(runtimeConfig),
    },
    {
      provide: NgxSeoService,
      useFactory: () => {
        const service = new NgxSeoService();
        inject<DestroyRef>(DestroyRef).onDestroy(() => service.ngOnDestroy());
        return service;
      },
    },
    {
      provide: ENVIRONMENT_INITIALIZER,
      multi: true,
      useValue: () => {
        inject(NgxSeoService);
      },
    },
  ]);
}

export function provideNgxSeoLocale(options: NgxSeoLocaleOptions = {}): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: NGX_SEO_LOCALE_OPTIONS, useValue: options },
    {
      provide: NgxSeoLocaleService,
      useFactory: () => new NgxSeoLocaleService(),
    },
    {
      provide: APP_INITIALIZER,
      multi: true,
      useFactory: () => {
        const service = inject<NgxSeoLocaleService>(NgxSeoLocaleService);
        return () => service.initialize();
      },
    },
  ]);
}
