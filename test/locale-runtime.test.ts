import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SeoLocaleRuntime, isRtlLocale } from '../src/locale-runtime.js';
import type { SeoMetadata } from '../src/metadata/types.js';

function createMetadata(): SeoMetadata {
  return {
    title: 'MiBudsClient',
    description: 'Desktop app',
    i18n: {
      provider: 'ngx-translate',
      defaultLocale: 'en-US',
      locales: ['en-US', 'tr-TR', 'ar-SA'],
      pages: {
        home: { 'en-US': '/', 'tr-TR': '/tr', 'ar-SA': '/ar' },
        about: { 'en-US': '/about', 'tr-TR': '/tr/about', 'ar-SA': '/ar/about' },
      },
    },
  };
}

test('isRtlLocale identifies RTL languages and scripts', () => {
  assert.equal(isRtlLocale('ar-SA'), true);
  assert.equal(isRtlLocale('he-IL'), true);
  assert.equal(isRtlLocale('fa-IR'), true);
  assert.equal(isRtlLocale('ku-Arab'), true);
  assert.equal(isRtlLocale('en-US'), false);
  assert.equal(isRtlLocale('tr-TR'), false);
});

test('SeoLocaleRuntime resolves active locale, alternate links, RTL dir, and SEO catalogs', async () => {
  const doc = {
    location: { pathname: '/ar/about' },
    documentElement: { lang: '', dir: '' },
  };
  const metadata = createMetadata();
  const applied: Array<{ locale: string; defaultLocale: string; keys: string[] }> = [];

  const runtime = new SeoLocaleRuntime(doc, metadata, {
    locales: [
      { code: 'en-US', label: 'English', menuLabel: 'Language' },
      { code: 'tr-TR', label: 'Türkçe', menuLabel: 'Dil' },
      { code: 'ar-SA', label: 'العربية', menuLabel: 'اللغة' },
    ],
    loadCatalog: async (code) =>
      code === 'ar-SA'
        ? {
            'seo.home.title': 'عنوان عربي',
            seo: { about: { description: 'وصف عربي' } },
            hero: { title: 'مرحبا' },
          }
        : { 'seo.home.title': 'English Title', hero: { title: 'Hello' } },
    applyTranslations: ({ locale, defaultLocale, catalog }) => {
      applied.push({ locale, defaultLocale, keys: Object.keys(catalog) });
    },
  });

  assert.equal(runtime.active.code, 'ar-SA');
  assert.equal(runtime.active.dir, 'rtl');
  assert.equal(runtime.active.label, 'العربية');
  assert.equal(runtime.alternatePath('tr-TR'), '/tr/about');
  assert.equal(runtime.alternatePath('en-US'), '/about');
  assert.deepEqual(
    runtime.links.map((item) => ({ code: item.code, href: item.href, active: item.active })),
    [
      { code: 'en-US', href: '/about', active: false },
      { code: 'tr-TR', href: '/tr/about', active: false },
      { code: 'ar-SA', href: '/ar/about', active: true },
    ],
  );

  await runtime.initialize();

  assert.equal(doc.documentElement.lang, 'ar-SA');
  assert.equal(doc.documentElement.dir, 'rtl');
  assert.deepEqual(metadata.i18n?.catalogs?.['ar-SA'], {
    'seo.home.title': 'عنوان عربي',
    'seo.about.description': 'وصف عربي',
  });
  assert.equal(applied.length, 1);
  assert.equal(applied[0]?.locale, 'ar-SA');
  assert.equal(applied[0]?.defaultLocale, 'en-US');
});

test('SeoLocaleRuntime falls back to defaultLocale on unknown paths without duplicate catalog loads', async () => {
  const doc = {
    location: { pathname: '/unknown' },
    documentElement: { lang: '', dir: '' },
  };
  let loadCalls = 0;

  const runtime = new SeoLocaleRuntime(doc, createMetadata(), {
    loadCatalog: () => {
      loadCalls += 1;
      return { 'seo.home.title': 'Home' };
    },
  });

  assert.equal(runtime.active.code, 'en-US');
  assert.equal(runtime.active.dir, 'ltr');

  await runtime.initialize();

  assert.equal(loadCalls, 1);
  assert.equal(doc.documentElement.lang, 'en-US');
  assert.equal(doc.documentElement.dir, 'ltr');
});
