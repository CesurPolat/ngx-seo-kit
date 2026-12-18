export function languageSetup(locale?: string) {
  return { title: 'Language setup', details: [
    'Current locale: ' + (locale ?? 'Not set'),
    'Configuration: Set metadata.i18n in your SEO config with defaultLocale, locales and pages.',
    'Example: { "defaultLocale": "en", "locales": ["en", "tr"], "pages": { "home": { "en": "/", "tr": "/tr" } } }',
    'Routes: Include each translated page in sitemap.routes and implement those routes in Angular.',
    'Next step: Run npx ngx-seo-kit i18n extract and restart the CLI.',
  ] };
}
