import { safeJson } from '../utils.js';
import type {
  AggregateRatingJsonLd,
  ArticleJsonLd,
  ArticleJsonLdType,
  BreadcrumbListJsonLd,
  JsonLdAuthor,
  JsonLdBrand,
  JsonLdOffer,
  OrganizationJsonLd,
  ProductJsonLd,
  SoftwareApplicationJsonLd,
  SoftwareApplicationJsonLdType,
  TypedJsonLd,
  WebSiteJsonLd,
} from './types.js';

const SCHEMA_CONTEXT = 'https://schema.org';
const ISO_DATE_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

export function createWebSiteJsonLd(
  input: Omit<WebSiteJsonLd, '@type'>,
): WebSiteJsonLd {
  return { '@type': 'WebSite', ...input };
}

export function createOrganizationJsonLd(
  input: Omit<OrganizationJsonLd, '@type'>,
): OrganizationJsonLd {
  return { '@type': 'Organization', ...input };
}

export function createBreadcrumbListJsonLd(
  input: Omit<BreadcrumbListJsonLd, '@type'>,
): BreadcrumbListJsonLd {
  return { '@type': 'BreadcrumbList', ...input };
}

export function createArticleJsonLd(
  input: Omit<ArticleJsonLd, '@type'> & { type?: ArticleJsonLdType },
): ArticleJsonLd {
  const { type = 'Article', ...rest } = input;
  return { '@type': type, ...rest };
}

type Business = import('./types.js').LocalBusinessJsonLd;

export function createLocalBusinessJsonLd(input: Omit<Business, '@type'>): Business {
  const item = { ...input, '@type': 'LocalBusiness' as const };
  validateJsonLd(item);
  return item;
}

export function createProductJsonLd(
  input: Omit<ProductJsonLd, '@type'>,
): ProductJsonLd {
  return { '@type': 'Product', ...input };
}

export function createSoftwareApplicationJsonLd(
  input: Omit<SoftwareApplicationJsonLd, '@type'> & { type?: SoftwareApplicationJsonLdType },
): SoftwareApplicationJsonLd {
  const { type = 'SoftwareApplication', ...rest } = input;
  return { '@type': type, ...rest };
}

export function normalizeJsonLd(
  value: TypedJsonLd | readonly TypedJsonLd[],
): readonly TypedJsonLd[] {
  return Array.isArray(value)
    ? [...(value as readonly TypedJsonLd[])]
    : [value as TypedJsonLd];
}

export function validateJsonLd(
  value: TypedJsonLd | readonly TypedJsonLd[],
  path = 'jsonLd',
): void {
  const isArray = Array.isArray(value);
  const items = normalizeJsonLd(value);

  const locations = new Map<string, string>();
  items.forEach((schema, index) => {
    const itemPath = isArray ? `${path}[${index}]` : path;
    validateJsonLdItem(schema, itemPath);
    if (schema['@type'] === 'LocalBusiness') {
      const a = schema.address;
      const address = [a?.streetAddress, a?.addressLocality, a?.postalCode, a?.addressCountry];
      const geo = schema.geo;
      const blank = (v: unknown) => typeof v !== 'string' || !v.trim();
      if (a?.['@type'] !== 'PostalAddress' || address.some(blank) || blank(schema.name)
        || blank(schema.telephone) || !/^[+() .0-9-]+$/.test(schema.telephone)
        || schema.telephone.replace(/\D/g, '').length < 5
        || (schema['@id'] !== undefined && blank(schema['@id']))
        || (geo !== undefined && (geo?.['@type'] !== 'GeoCoordinates'
          || !Number.isFinite(geo.latitude) || Math.abs(geo.latitude) > 90
          || !Number.isFinite(geo.longitude) || Math.abs(geo.longitude) > 180))
        || [schema.areaServed, schema.openingHours].some(v => v !== undefined &&
          (Array.isArray(v) ? !v.length || v.some(blank) : blank(v)))) {
        throw new Error(itemPath + ': invalid LocalBusiness location.');
      }
      const place = [...address, a.addressRegion ?? ''].map(v => v.trim().toLowerCase()).join('|');
      const name = schema.name.trim().toLowerCase();
      const nap = name + '|' + place + '|' + schema.telephone.replace(/\D/g, '');
      for (const key of ['location:' + name + '|' + place, ...(schema['@id'] ? ['id:' + schema['@id']] : [])]) {
        if (locations.has(key) && locations.get(key) !== nap) throw new Error(itemPath + ': conflicting LocalBusiness NAP.');
        locations.set(key, nap);
      }
    }
  });
}

export function toSchemaOrgJsonLd(
  value: TypedJsonLd | readonly TypedJsonLd[],
  path = 'jsonLd',
): Record<string, unknown> {
  validateJsonLd(value, path);
  const items = normalizeJsonLd(value).map(normalizeSchemaItem);

  if (items.length === 1) {
    return {
      '@context': SCHEMA_CONTEXT,
      ...items[0],
    };
  }

  return {
    '@context': SCHEMA_CONTEXT,
    '@graph': items,
  };
}

export function serializeJsonLd(
  value: TypedJsonLd | readonly TypedJsonLd[],
  path = 'jsonLd',
): string {
  return safeJson(toSchemaOrgJsonLd(value, path));
}

export function generateJsonLdScripts(
  value: TypedJsonLd | readonly TypedJsonLd[],
  newline = '\n',
): string {
  const items = normalizeJsonLd(value);
  if (items.length === 0) return '';
  return ['<script type="application/ld+json">', serializeJsonLd(value), '</script>'].join(newline);
}

function validateJsonLdItem(schema: TypedJsonLd, path: string): void {
  switch (schema['@type']) {
    case 'WebSite':
      requireNonEmptyString(schema.name, `${path}.name`);
      requireAbsoluteHttpUrl(schema.url, `${path}.url`);
      optionalAbsoluteHttpUrl(schema.image, `${path}.image`);
      return;

    case 'Organization':
      requireNonEmptyString(schema.name, `${path}.name`);
      optionalAbsoluteHttpUrl(schema.url, `${path}.url`);
      optionalAbsoluteHttpUrl(schema.logo, `${path}.logo`);
      if (schema.sameAs) {
        schema.sameAs.forEach((entry, index) => {
          requireAbsoluteHttpUrl(entry, `${path}.sameAs[${index}]`);
        });
      }
      return;

    case 'BreadcrumbList':
      if (!Array.isArray(schema.itemListElement)) {
        throw new Error(`${path}.itemListElement must be an array.`);
      }
      schema.itemListElement.forEach((item, index) => {
        const entryPath = `${path}.itemListElement[${index}]`;
        requireNonEmptyString(item.name, `${entryPath}.name`);
        requireAbsoluteHttpUrl(item.item, `${entryPath}.item`);
        if (item.position !== undefined && (!Number.isInteger(item.position) || item.position < 1)) {
          throw new Error(`${entryPath}.position must be a positive integer.`);
        }
      });
      return;

    case 'Article':
    case 'BlogPosting':
    case 'NewsArticle':
      requireNonEmptyString(schema.headline, `${path}.headline`);
      optionalAbsoluteHttpUrl(schema.url, `${path}.url`);
      optionalAbsoluteHttpUrl(schema.mainEntityOfPage, `${path}.mainEntityOfPage`);
      validateOptionalUrlOrList(schema.image, `${path}.image`);
      optionalIsoDate(schema.datePublished, `${path}.datePublished`);
      optionalIsoDate(schema.dateModified, `${path}.dateModified`);
      if (schema.author !== undefined) {
        const authors = Array.isArray(schema.author) ? schema.author : [schema.author];
        authors.forEach((author, index) => {
          const authorPath = Array.isArray(schema.author)
            ? `${path}.author[${index}]`
            : `${path}.author`;
          validateAuthor(author, authorPath);
        });
      }
      if (schema.publisher !== undefined) {
        requireNonEmptyString(schema.publisher.name, `${path}.publisher.name`);
        optionalAbsoluteHttpUrl(schema.publisher.url, `${path}.publisher.url`);
        optionalAbsoluteHttpUrl(schema.publisher.logo, `${path}.publisher.logo`);
      }
      return;

    case 'Product':
      requireNonEmptyString(schema.name, `${path}.name`);
      optionalAbsoluteHttpUrl(schema.url, `${path}.url`);
      validateOptionalUrlOrList(schema.image, `${path}.image`);
      if (schema.brand !== undefined) {
        validateBrand(schema.brand, `${path}.brand`);
      }
      validateOptionalOffers(schema.offers, `${path}.offers`);
      if (schema.aggregateRating !== undefined) {
        validateAggregateRating(schema.aggregateRating, `${path}.aggregateRating`);
      }
      return;

    case 'SoftwareApplication':
    case 'WebApplication':
    case 'MobileApplication':
      requireNonEmptyString(schema.name, `${path}.name`);
      optionalAbsoluteHttpUrl(schema.url, `${path}.url`);
      validateOptionalUrlOrList(schema.image, `${path}.image`);
      validateOptionalUrlOrList(schema.screenshot, `${path}.screenshot`);
      optionalAbsoluteHttpUrl(schema.downloadUrl, `${path}.downloadUrl`);
      optionalAbsoluteHttpUrl(schema.installUrl, `${path}.installUrl`);
      if (schema.license !== undefined && looksLikeUrl(schema.license)) {
        requireAbsoluteHttpUrl(schema.license, `${path}.license`);
      }
      if (schema.author !== undefined) {
        validateAuthor(schema.author, `${path}.author`);
      }
      if (schema.publisher !== undefined) {
        validateAuthor(schema.publisher, `${path}.publisher`);
      }
      validateOptionalOffers(schema.offers, `${path}.offers`);
      if (schema.aggregateRating !== undefined) {
        validateAggregateRating(schema.aggregateRating, `${path}.aggregateRating`);
      }
      return;
  }
}

function normalizeSchemaItem(schema: TypedJsonLd): Record<string, unknown> {
  switch (schema['@type']) {
    case 'BreadcrumbList':
      return {
        '@type': 'BreadcrumbList',
        itemListElement: schema.itemListElement.map((item, index) => ({
          '@type': 'ListItem',
          position: item.position ?? index + 1,
          name: item.name.trim(),
          item: item.item.trim(),
        })),
      };

    case 'Article':
    case 'BlogPosting':
    case 'NewsArticle':
      return {
        ...schema,
        ...(schema.author !== undefined
          ? {
              author: Array.isArray(schema.author)
                ? schema.author.map(normalizeAuthor)
                : normalizeAuthor(schema.author as JsonLdAuthor),
            }
          : {}),
        ...(schema.publisher !== undefined
          ? {
              publisher: {
                '@type': 'Organization',
                name: schema.publisher.name.trim(),
                ...(schema.publisher.url ? { url: schema.publisher.url.trim() } : {}),
                ...(schema.publisher.logo
                  ? {
                      logo: {
                        '@type': 'ImageObject',
                        url: schema.publisher.logo.trim(),
                      },
                    }
                  : {}),
              },
            }
          : {}),
      };

    case 'Product':
      return {
        ...schema,
        ...(schema.brand !== undefined ? { brand: normalizeBrand(schema.brand) } : {}),
        ...(schema.offers !== undefined ? { offers: normalizeOffers(schema.offers) } : {}),
        ...(schema.aggregateRating !== undefined
          ? { aggregateRating: normalizeAggregateRating(schema.aggregateRating) }
          : {}),
      };

    case 'SoftwareApplication':
    case 'WebApplication':
    case 'MobileApplication':
      return {
        ...schema,
        ...(schema.author !== undefined ? { author: normalizeAuthor(schema.author) } : {}),
        ...(schema.publisher !== undefined ? { publisher: normalizeAuthor(schema.publisher) } : {}),
        ...(schema.offers !== undefined ? { offers: normalizeOffers(schema.offers) } : {}),
        ...(schema.aggregateRating !== undefined
          ? { aggregateRating: normalizeAggregateRating(schema.aggregateRating) }
          : {}),
      };

    default:
      return { ...schema };
  }
}

function normalizeAuthor(author: JsonLdAuthor): Record<string, unknown> {
  if (typeof author === 'string') {
    return { '@type': 'Person', name: author.trim() };
  }
  return { ...author, name: author.name.trim() };
}

function normalizeBrand(brand: JsonLdBrand): Record<string, unknown> {
  if (typeof brand === 'string') {
    return { '@type': 'Brand', name: brand.trim() };
  }
  return { '@type': brand['@type'] ?? 'Brand', name: brand.name.trim() };
}

function normalizeOffers(
  offers: JsonLdOffer | readonly JsonLdOffer[],
): Record<string, unknown> | readonly Record<string, unknown>[] {
  return Array.isArray(offers)
    ? (offers as readonly JsonLdOffer[]).map(normalizeSingleOffer)
    : normalizeSingleOffer(offers as JsonLdOffer);
}

function normalizeSingleOffer(offer: JsonLdOffer): Record<string, unknown> {
  const availability = offer.availability
    ? offer.availability.startsWith('http://') || offer.availability.startsWith('https://')
      ? offer.availability
      : `${SCHEMA_CONTEXT}/${offer.availability}`
    : undefined;

  return {
    '@type': 'Offer',
    ...offer,
    ...(availability ? { availability } : {}),
  };
}

function normalizeAggregateRating(rating: AggregateRatingJsonLd): Record<string, unknown> {
  return {
    '@type': 'AggregateRating',
    ...rating,
  };
}

function validateAuthor(author: JsonLdAuthor, path: string): void {
  if (typeof author === 'string') {
    requireNonEmptyString(author, path);
    return;
  }
  requireNonEmptyString(author.name, `${path}.name`);
  optionalAbsoluteHttpUrl(author.url, `${path}.url`);
  if (author['@type'] === 'Organization') {
    optionalAbsoluteHttpUrl(author.logo, `${path}.logo`);
  }
}

function validateBrand(brand: JsonLdBrand, path: string): void {
  if (typeof brand === 'string') {
    requireNonEmptyString(brand, path);
    return;
  }
  requireNonEmptyString(brand.name, `${path}.name`);
}

function validateOptionalOffers(
  offers: JsonLdOffer | readonly JsonLdOffer[] | undefined,
  path: string,
): void {
  if (offers === undefined) return;
  const list = Array.isArray(offers) ? (offers as readonly JsonLdOffer[]) : [offers as JsonLdOffer];
  list.forEach((offer, index) => {
    const offerPath = Array.isArray(offers) ? `${path}[${index}]` : path;
    const numericPrice = typeof offer.price === 'number' ? offer.price : Number(offer.price);
    if (
      (typeof offer.price === 'string' && offer.price.trim() === '') ||
      !Number.isFinite(numericPrice) ||
      numericPrice < 0
    ) {
      throw new Error(`${offerPath}.price must be a non-negative number.`);
    }
    if (typeof offer.priceCurrency !== 'string' || !CURRENCY_PATTERN.test(offer.priceCurrency.trim())) {
      throw new Error(`${offerPath}.priceCurrency must be a 3-letter ISO 4217 code (e.g. USD, TRY).`);
    }
    optionalAbsoluteHttpUrl(offer.url, `${offerPath}.url`);
    optionalIsoDate(offer.priceValidUntil, `${offerPath}.priceValidUntil`);
  });
}

function validateAggregateRating(rating: AggregateRatingJsonLd, path: string): void {
  if (!Number.isFinite(rating.ratingValue)) {
    throw new Error(`${path}.ratingValue must be a finite number.`);
  }
  if (rating.ratingCount === undefined && rating.reviewCount === undefined) {
    throw new Error(`${path} requires ratingCount or reviewCount.`);
  }
  if (rating.ratingCount !== undefined && (!Number.isInteger(rating.ratingCount) || rating.ratingCount < 1)) {
    throw new Error(`${path}.ratingCount must be a positive integer.`);
  }
  if (rating.reviewCount !== undefined && (!Number.isInteger(rating.reviewCount) || rating.reviewCount < 1)) {
    throw new Error(`${path}.reviewCount must be a positive integer.`);
  }
  if (rating.bestRating !== undefined && !Number.isFinite(rating.bestRating)) {
    throw new Error(`${path}.bestRating must be a finite number.`);
  }
  if (rating.worstRating !== undefined && !Number.isFinite(rating.worstRating)) {
    throw new Error(`${path}.worstRating must be a finite number.`);
  }
}

function requireNonEmptyString(value: string | undefined, path: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${path} cannot be empty.`);
  }
}

function optionalAbsoluteHttpUrl(value: string | undefined, path: string): void {
  if (value !== undefined) requireAbsoluteHttpUrl(value, path);
}

function validateOptionalUrlOrList(
  value: string | readonly string[] | undefined,
  path: string,
): void {
  if (value === undefined) return;
  if (typeof value === 'string') {
    requireAbsoluteHttpUrl(value, path);
    return;
  }
  value.forEach((entry, index) => {
    requireAbsoluteHttpUrl(entry, `${path}[${index}]`);
  });
}

function requireAbsoluteHttpUrl(value: string, path: string): void {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(`${path} must be an absolute URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${path} must use http or https.`);
  }
}

function optionalIsoDate(value: string | undefined, path: string): void {
  if (value === undefined) return;
  const trimmed = value.trim();
  if (!ISO_DATE_PATTERN.test(trimmed) || Number.isNaN(Date.parse(trimmed))) {
    throw new Error(`${path} must be a valid ISO 8601 date (e.g. 2026-12-17).`);
  }
  const year = Number(trimmed.slice(0, 4));
  const month = Number(trimmed.slice(5, 7));
  const day = Number(trimmed.slice(8, 10));
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() + 1 !== month ||
    parsed.getUTCDate() !== day
  ) {
    throw new Error(`${path} must be a valid calendar date.`);
  }
}

function looksLikeUrl(value: string): boolean {
  const trimmed = value.trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
}
