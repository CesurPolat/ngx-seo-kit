import { DOCUMENT } from '@angular/common';
import {
  DestroyRef,
  ENVIRONMENT_INITIALIZER,
  EnvironmentProviders,
  InjectionToken,
  inject,
  makeEnvironmentProviders,
} from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { Router } from '@angular/router';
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

export interface NgxSeoRuntimeConfig {
  siteUrl: string;
  metadata: SeoMetadata;
}

export type NgxSeoProviderConfig = NgxSeoRuntimeConfig | Pick<NgxSeoConfig, 'siteUrl' | 'metadata'>;

export const NGX_SEO_CONFIG = new InjectionToken<NgxSeoRuntimeConfig>('NGX_SEO_CONFIG');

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
    { provide: NGX_SEO_CONFIG, useValue: runtimeConfig },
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
