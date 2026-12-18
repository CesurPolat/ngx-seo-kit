export const ROBOTS_DIRECTIVES = [
  'index',
  'noindex',
  'follow',
  'nofollow',
  'noarchive',
  'nosnippet',
  'noimageindex',
] as const;

export type RobotsDirective = (typeof ROBOTS_DIRECTIVES)[number];
export type RobotsValue = string | readonly RobotsDirective[];
export type TwitterCard = 'summary' | 'summary_large_image' | 'app' | 'player';

export interface JsonLdPerson {
  '@type': 'Person';
  name: string;
  url?: string;
}

export interface JsonLdOrganizationRef {
  '@type': 'Organization';
  name: string;
  url?: string;
  logo?: string;
}

export type JsonLdAuthor = string | JsonLdPerson | JsonLdOrganizationRef;

export type JsonLdBrand =
  | string
  | {
      '@type'?: 'Brand' | 'Organization';
      name: string;
    };

export type OfferAvailability =
  | 'InStock'
  | 'OutOfStock'
  | 'PreOrder'
  | 'Discontinued'
  | 'LimitedAvailability'
  | 'OnlineOnly'
  | 'InStoreOnly'
  | 'SoldOut'
  | (string & {});

export interface JsonLdOffer {
  '@type'?: 'Offer';
  price: number | string;
  priceCurrency: string;
  availability?: OfferAvailability;
  url?: string;
  priceValidUntil?: string;
}

export interface AggregateRatingJsonLd {
  '@type'?: 'AggregateRating';
  ratingValue: number;
  ratingCount?: number;
  reviewCount?: number;
  bestRating?: number;
  worstRating?: number;
}

export interface WebSiteJsonLd {
  '@type': 'WebSite';
  name: string;
  url: string;
  description?: string;
  image?: string;
}

export interface OrganizationJsonLd {
  '@type': 'Organization';
  name: string;
  url?: string;
  logo?: string;
  sameAs?: readonly string[];
}

export interface BreadcrumbItemJsonLd {
  '@type'?: 'ListItem';
  name: string;
  item: string;
  position?: number;
}

export interface BreadcrumbListJsonLd {
  '@type': 'BreadcrumbList';
  itemListElement: readonly BreadcrumbItemJsonLd[];
}

export type ArticleJsonLdType = 'Article' | 'BlogPosting' | 'NewsArticle';

export interface ArticleJsonLd {
  '@type': ArticleJsonLdType;
  headline: string;
  description?: string;
  url?: string;
  image?: string | readonly string[];
  datePublished?: string;
  dateModified?: string;
  author?: JsonLdAuthor | readonly JsonLdAuthor[];
  publisher?: OrganizationJsonLd | Omit<OrganizationJsonLd, '@type'>;
  mainEntityOfPage?: string;
  inLanguage?: string;
  keywords?: string | readonly string[];
}

export interface ProductJsonLd {
  '@type': 'Product';
  name: string;
  description?: string;
  image?: string | readonly string[];
  url?: string;
  sku?: string;
  gtin?: string;
  mpn?: string;
  brand?: JsonLdBrand;
  category?: string | readonly string[];
  offers?: JsonLdOffer | readonly JsonLdOffer[];
  aggregateRating?: AggregateRatingJsonLd;
}

export type SoftwareApplicationJsonLdType =
  | 'SoftwareApplication'
  | 'WebApplication'
  | 'MobileApplication';

export interface SoftwareApplicationJsonLd {
  '@type': SoftwareApplicationJsonLdType;
  name: string;
  description?: string;
  url?: string;
  image?: string | readonly string[];
  screenshot?: string | readonly string[];
  applicationCategory?: string;
  operatingSystem?: string;
  softwareVersion?: string;
  downloadUrl?: string;
  installUrl?: string;
  releaseNotes?: string;
  license?: string;
  author?: JsonLdAuthor;
  publisher?: JsonLdAuthor;
  offers?: JsonLdOffer | readonly JsonLdOffer[];
  aggregateRating?: AggregateRatingJsonLd;
  featureList?: string | readonly string[];
}

export interface LocalBusinessJsonLd {
  '@type': 'LocalBusiness';
  '@id'?: string;
  name: string;
  telephone: string;
  address: { '@type': 'PostalAddress'; streetAddress: string; addressLocality: string; postalCode: string; addressCountry: string; addressRegion?: string };
  geo?: { '@type': 'GeoCoordinates'; latitude: number; longitude: number };
  openingHours?: string | readonly string[];
  areaServed?: string | readonly string[];
}

export type TypedJsonLd =
  | LocalBusinessJsonLd
  | WebSiteJsonLd
  | OrganizationJsonLd
  | BreadcrumbListJsonLd
  | ArticleJsonLd
  | ProductJsonLd
  | SoftwareApplicationJsonLd;

export interface SeoMetadata {
  title: string;
  description?: string;
  canonical?: string;
  robots?: RobotsValue;
  image?: string;
  ogType?: string;
  siteName?: string;
  i18n?: import('../languages.js').SeoI18n;
  alternates?: Record<string,string>;
  locale?: string;
  twitterCard?: TwitterCard;
  jsonLd?: TypedJsonLd | readonly TypedJsonLd[];
}

export interface SeoRouteData extends Partial<SeoMetadata> {}

export interface ResolvedSeoMetadata extends Omit<SeoMetadata, 'robots' | 'canonical'> {
  title: string;
  canonical: string;
  robots?: string;
}
