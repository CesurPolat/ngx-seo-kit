import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  createBreadcrumbListJsonLd,
  createOrganizationJsonLd,
  createWebSiteJsonLd,
  resolveSeoMetadata,
} from '../src/index.js';
import { createSoftwareApplicationJsonLd, defineSeoConfig } from '../src/browser.js';
import { SeoMetadataRuntime } from '../src/metadata/runtime.js';

test('resolves route metadata over parent and global fallbacks', () => {
  const result = resolveSeoMetadata(
    { title: 'Global', description: 'Default', canonical: 'https://example.com/' },
    [
      { title: 'Products', description: 'Products page' },
      { title: 'Widget', image: 'https://example.com/widget.png', robots: ['index', 'follow'] },
    ],
    '/products/widget',
    'https://example.com',
  );

  assert.equal(result.title, 'Widget');
  assert.equal(result.description, 'Products page');
  assert.equal(result.canonical, 'https://example.com/products/widget');
  assert.equal(result.robots, 'index,follow');
});

test('normalizes robots strings and rejects invalid URLs', () => {
  assert.throws(
    () => resolveSeoMetadata({ title: 'Home' }, [], '/', 'javascript:alert(1)'),
    /absolute URL|http or https/,
  );
  assert.throws(
    () => resolveSeoMetadata({ title: 'Home' }, [{ robots: 'no index' }], '/', 'https://example.com'),
    /invalid directive/,
  );
});

test('creates typed JSON-LD blocks', () => {
  assert.deepEqual(createWebSiteJsonLd({ name: 'Example', url: 'https://example.com' }), {
    '@type': 'WebSite', name: 'Example', url: 'https://example.com',
  });
  assert.deepEqual(createOrganizationJsonLd({ name: 'Example Inc.' }), {
    '@type': 'Organization', name: 'Example Inc.',
  });
  assert.equal(createBreadcrumbListJsonLd({ itemListElement: [] })['@type'], 'BreadcrumbList');
});

test('SeoMetadataRuntime passes Angular Meta attribute-only selectors without meta[...] wrapper', () => {
  const selectors: string[] = [];
  const runtime = new SeoMetadataRuntime(
    {
      title: { setTitle() {} },
      meta: {
        updateTag(_tag, selector) {
          if (selector) selectors.push(selector);
        },
        removeTag(selector) {
          selectors.push(selector);
        },
      },
      document: {
        querySelector() {
          return null;
        },
        head: { appendChild() {} },
        createElement() {
          return { setAttribute() {} };
        },
      },
    },
    {
      title: 'MiBudsClient',
      description: 'Desktop app',
      image: 'https://mibuds.cesurpolat.dev/media/acik.webp',
    },
    'https://mibuds.cesurpolat.dev',
  );

  runtime.update([], '/');

  assert.ok(selectors.includes('name="description"'));
  assert.ok(selectors.includes('property="og:url"'));
  assert.ok(selectors.includes('name="robots"'));
  assert.ok(
    selectors.every((selector) => !selector.startsWith('meta[')),
    `Expected attribute-only selectors for Angular Meta, received: ${selectors.join(', ')}`,
  );
});

test('browser/config entrypoint stays free of Node built-in imports', async () => {
  const config = defineSeoConfig({
    siteUrl: 'https://mibuds.cesurpolat.dev',
    sitemap: { routes: ['/'] },
    metadata: {
      title: 'MiBudsClient',
      jsonLd: [createSoftwareApplicationJsonLd({ name: 'MiBudsClient' })],
    },
  });
  assert.equal(config.siteUrl, 'https://mibuds.cesurpolat.dev');

  const source = await readFile(new URL('../src/browser.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /node:/);
});

test('angular entrypoint avoids @Injectable decorators that require JIT compilation in AOT apps', async () => {
  const angularOutput = await readFile(new URL('../src/angular.js', import.meta.url), 'utf8');
  assert.doesNotMatch(angularOutput, /__decorate/);
  assert.doesNotMatch(angularOutput, /\bInjectable\b/);
});
