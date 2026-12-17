import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createArticleJsonLd,
  createBreadcrumbListJsonLd,
  createOrganizationJsonLd,
  createProductJsonLd,
  createSoftwareApplicationJsonLd,
  createWebSiteJsonLd,
  generateJsonLdScripts,
  generateSocialMetadataSnippet,
  serializeJsonLd,
  toSchemaOrgJsonLd,
  validateJsonLd,
} from '../src/index.js';
import { SeoMetadataRuntime } from '../src/metadata/runtime.js';

test('creates and serializes Article / BlogPosting JSON-LD with normalized author and publisher logo', () => {
  const article = createArticleJsonLd({
    type: 'BlogPosting',
    headline: 'Build-Time SEO in Angular',
    description: 'How to automate sitemaps and structured data.',
    url: 'https://example.com/blog/angular-seo',
    image: 'https://example.com/blog/angular-seo.png',
    datePublished: '2026-12-17',
    dateModified: '2026-12-17T12:00:00Z',
    author: 'Cesur Polat',
    publisher: {
      name: 'Example Dev',
      url: 'https://example.com',
      logo: 'https://example.com/logo.png',
    },
  });

  assert.equal(article['@type'], 'BlogPosting');

  const schema = toSchemaOrgJsonLd(article);
  assert.equal(schema['@context'], 'https://schema.org');
  assert.equal(schema['@type'], 'BlogPosting');
  assert.deepEqual(schema.author, { '@type': 'Person', name: 'Cesur Polat' });
  assert.deepEqual(schema.publisher, {
    '@type': 'Organization',
    name: 'Example Dev',
    url: 'https://example.com',
    logo: { '@type': 'ImageObject', url: 'https://example.com/logo.png' },
  });
});

test('creates and serializes Product JSON-LD with Offer availability expansion and AggregateRating', () => {
  const product = createProductJsonLd({
    name: 'Pro Audio Headphones',
    description: 'Studio reference headphones.',
    image: ['https://example.com/p1.png', 'https://example.com/p2.png'],
    sku: 'PAH-001',
    brand: 'SoundCraft',
    offers: {
      price: 199.9,
      priceCurrency: 'USD',
      availability: 'InStock',
      url: 'https://example.com/products/pah-001',
      priceValidUntil: '2027-01-31',
    },
    aggregateRating: {
      ratingValue: 4.8,
      reviewCount: 42,
    },
  });

  const schema = toSchemaOrgJsonLd(product);
  assert.equal(schema['@context'], 'https://schema.org');
  assert.equal(schema['@type'], 'Product');
  assert.deepEqual(schema.brand, { '@type': 'Brand', name: 'SoundCraft' });
  assert.deepEqual(schema.offers, {
    '@type': 'Offer',
    price: 199.9,
    priceCurrency: 'USD',
    availability: 'https://schema.org/InStock',
    url: 'https://example.com/products/pah-001',
    priceValidUntil: '2027-01-31',
  });
  assert.deepEqual(schema.aggregateRating, {
    '@type': 'AggregateRating',
    ratingValue: 4.8,
    reviewCount: 42,
  });
});

test('creates and serializes SoftwareApplication JSON-LD for MiBudsClient dogfooding scenario', () => {
  const app = createSoftwareApplicationJsonLd({
    name: 'MiBudsClient',
    description: 'Open-source Windows and Linux desktop client for Xiaomi and Redmi earbuds.',
    url: 'https://mibuds.cesurpolat.dev/',
    image: 'https://mibuds.cesurpolat.dev/media/acik.webp',
    applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Windows, Linux',
    softwareVersion: '1.4.0',
    downloadUrl: 'https://github.com/CesurPolat/MiBudsClient/releases',
    license: 'MIT',
    author: {
      '@type': 'Person',
      name: 'Cesur Polat',
      url: 'https://cesurpolat.dev',
    },
    offers: {
      price: 0,
      priceCurrency: 'USD',
    },
  });

  const script = generateJsonLdScripts(app);
  assert.match(script, /<script type="application\/ld\+json">/);
  assert.match(script, /"@context": "https:\/\/schema\.org"/);
  assert.match(script, /"@type": "SoftwareApplication"/);
  assert.match(script, /"softwareVersion": "1\.4\.0"/);
  assert.match(script, /"price": 0/);
  assert.match(script, /"license": "MIT"/);
});

test('serializes multiple JSON-LD blocks into @graph and enriches BreadcrumbList items', () => {
  const blocks = [
    createWebSiteJsonLd({ name: 'Example', url: 'https://example.com' }),
    createOrganizationJsonLd({ name: 'Example Inc.', url: 'https://example.com' }),
    createBreadcrumbListJsonLd({
      itemListElement: [
        { name: 'Home', item: 'https://example.com/' },
        { name: 'Blog', item: 'https://example.com/blog' },
      ],
    }),
  ];

  const schema = toSchemaOrgJsonLd(blocks);
  assert.equal(schema['@context'], 'https://schema.org');
  assert.ok(Array.isArray(schema['@graph']));
  assert.equal(schema['@graph'].length, 3);
  assert.deepEqual(schema['@graph'][2], {
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://example.com/' },
      { '@type': 'ListItem', position: 2, name: 'Blog', item: 'https://example.com/blog' },
    ],
  });
});

test('escapes script-breaking characters and handles empty arrays safely', () => {
  const serialized = serializeJsonLd(
    createArticleJsonLd({ headline: 'Test </script><script>alert(1)</script>' }),
  );
  assert.doesNotMatch(serialized, /<\/script>/);
  assert.match(serialized, /\\u003c\/script\\u003e/);
  assert.equal(generateJsonLdScripts([]), '');
});

test('reports clear source-path validation errors for invalid JSON-LD fields', () => {
  assert.throws(
    () => validateJsonLd(createArticleJsonLd({ headline: '   ' }), 'metadata.jsonLd'),
    /metadata\.jsonLd\.headline cannot be empty/,
  );

  assert.throws(
    () =>
      validateJsonLd(
        createArticleJsonLd({ headline: 'Post', datePublished: '2026-02-30' }),
        'metadata.jsonLd',
      ),
    /metadata\.jsonLd\.datePublished must be a valid calendar date/,
  );

  assert.throws(
    () =>
      validateJsonLd(
        [
          createWebSiteJsonLd({ name: 'Site', url: 'https://example.com' }),
          createProductJsonLd({
            name: 'Item',
            offers: { price: 10, priceCurrency: 'tl' },
          }),
        ],
        'metadata.jsonLd',
      ),
    /metadata\.jsonLd\[1\]\.offers\.priceCurrency must be a 3-letter ISO 4217 code/,
  );

  assert.throws(
    () =>
      validateJsonLd(
        createProductJsonLd({
          name: 'Item',
          offers: { price: -5, priceCurrency: 'USD' },
        }),
      ),
    /jsonLd\.offers\.price must be a non-negative number/,
  );

  assert.throws(
    () =>
      validateJsonLd(
        createProductJsonLd({
          name: 'Item',
          aggregateRating: { ratingValue: 4.5 },
        }),
      ),
    /jsonLd\.aggregateRating requires ratingCount or reviewCount/,
  );

  assert.throws(
    () =>
      validateJsonLd(
        createSoftwareApplicationJsonLd({
          name: 'App',
          downloadUrl: '/downloads/app.exe',
        }),
      ),
    /jsonLd\.downloadUrl must be an absolute URL/,
  );

  assert.throws(
    () =>
      validateJsonLd(
        createBreadcrumbListJsonLd({
          itemListElement: [{ name: 'Home', item: 'https://example.com/', position: 0 }],
        }),
      ),
    /jsonLd\.itemListElement\[0\]\.position must be a positive integer/,
  );
});

test('wires validated @context/@graph JSON-LD into social metadata snippet', () => {
  const appSchema = createSoftwareApplicationJsonLd({
    name: 'MiBudsClient',
    url: 'https://mibuds.cesurpolat.dev/',
  });

  const singleSnippet = generateSocialMetadataSnippet({
    title: 'MiBudsClient',
    description: 'Desktop app for Xiaomi earbuds',
    url: 'https://mibuds.cesurpolat.dev/',
    image: 'https://mibuds.cesurpolat.dev/media/acik.webp',
    jsonLd: appSchema,
  });
  assert.match(singleSnippet, /"@context": "https:\/\/schema\.org"/);
  assert.match(singleSnippet, /"@type": "SoftwareApplication"/);

  const multiSnippet = generateSocialMetadataSnippet({
    title: 'MiBudsClient',
    description: 'Desktop app for Xiaomi earbuds',
    url: 'https://mibuds.cesurpolat.dev/',
    image: 'https://mibuds.cesurpolat.dev/media/acik.webp',
    jsonLd: [
      createWebSiteJsonLd({ name: 'MiBudsClient', url: 'https://mibuds.cesurpolat.dev/' }),
      appSchema,
    ],
  });
  assert.match(multiSnippet, /"@context": "https:\/\/schema\.org"/);
  assert.match(multiSnippet, /"@graph": \[/);
  assert.match(multiSnippet, /"@type": "SoftwareApplication"/);
});

test('SeoMetadataRuntime injects, replaces and removes validated JSON-LD script tags', () => {
  const nodes: Array<{
    tag: string;
    type?: string;
    textContent?: string;
    attrs: Record<string, string>;
    removed: boolean;
    remove(): void;
    setAttribute(name: string, value: string): void;
  }> = [];

  const runtime = new SeoMetadataRuntime(
    {
      title: { setTitle() {} },
      meta: { updateTag() {}, removeTag() {} },
      document: {
        querySelector(selector: string) {
          if (selector === 'script[data-ngx-seo-kit-json-ld]') {
            return nodes.find((n) => !n.removed && n.attrs['data-ngx-seo-kit-json-ld'] === 'true') ?? null;
          }
          if (selector === 'link[rel="canonical"]') {
            return nodes.find((n) => !n.removed && n.tag === 'link' && n.attrs.rel === 'canonical') ?? null;
          }
          return null;
        },
        head: {
          appendChild(node: unknown) {
            nodes.push(node as (typeof nodes)[number]);
          },
        },
        createElement(tag: string) {
          const el = {
            tag,
            attrs: {} as Record<string, string>,
            removed: false,
            remove() {
              this.removed = true;
            },
            setAttribute(name: string, value: string) {
              this.attrs[name] = value;
            },
          };
          return el;
        },
      },
    },
    {
      title: 'MiBudsClient',
      jsonLd: [
        createWebSiteJsonLd({ name: 'MiBudsClient', url: 'https://mibuds.cesurpolat.dev/' }),
        createSoftwareApplicationJsonLd({
          name: 'MiBudsClient',
          url: 'https://mibuds.cesurpolat.dev/',
        }),
      ],
    },
    'https://mibuds.cesurpolat.dev',
  );

  runtime.update([], '/');
  const activeScripts = () =>
    nodes.filter((n) => !n.removed && n.tag === 'script' && n.type === 'application/ld+json');

  assert.equal(activeScripts().length, 1);
  const firstParsed = JSON.parse(activeScripts()[0]!.textContent!);
  assert.equal(firstParsed['@context'], 'https://schema.org');
  assert.equal(firstParsed['@graph'].length, 2);
  assert.equal(firstParsed['@graph'][1]['@type'], 'SoftwareApplication');

  // Route override replaces previous script without duplicates
  runtime.update(
    [{ jsonLd: createArticleJsonLd({ headline: 'Release Notes', datePublished: '2026-12-17' }) }],
    '/releases',
  );
  assert.equal(activeScripts().length, 1);
  const secondParsed = JSON.parse(activeScripts()[0]!.textContent!);
  assert.equal(secondParsed['@context'], 'https://schema.org');
  assert.equal(secondParsed['@type'], 'Article');

  // Empty array removes JSON-LD script cleanly
  runtime.update([{ jsonLd: [] }], '/empty');
  assert.equal(activeScripts().length, 0);
});
