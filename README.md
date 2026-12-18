<p align="center">
  <img src="docs-src/public/banner.png" alt="ngx-seo-kit banner" width="100%" />
</p>

<p align="center">
  <strong>Build-time SEO tools for Angular applications.</strong><br />
  Generate sitemaps, robots.txt, metadata, structured data, and route-aware SEO output from one typed configuration.
</p>

<p align="center">
  <a href="https://ngx-seo-kit.cesurpolat.dev/">Documentation</a> ·
  <a href="https://github.com/CesurPolat/ngx-seo-kit/issues">Issues</a> ·
  <a href="LICENSE">MIT License</a>
</p>

## ✨ Features

- 🗺️ **Sitemap and robots generation** — Produce deterministic `sitemap.xml` and `robots.txt` files from Angular routes.
- 🧭 **Route-aware metadata** — Resolve titles, descriptions, canonicals, robots directives, Open Graph, Twitter cards, and JSON-LD.
- 🧪 **Build validation** — Validate configuration, detect duplicate routes, and fail CI when generated SEO files are invalid.
- 🔍 **Angular route discovery** — Export runtime routes from `ng test` or convert an in-memory Angular route tree to sitemap paths.
- 🛠️ **Interactive CLI** — Initialize configuration, install metadata, inspect project status, and run the complete SEO build pipeline.
- 📦 **Typed API** — Use the same configuration and helpers programmatically from Node.js or Angular.

## 📥 Install

```bash
npm install --save-dev ngx-seo-kit
```

Requires Node.js 20+. Angular is only required for Angular-specific features.

## 🚀 Quick start

Create `seo.config.ts` in the Angular project root:

```ts
import { defineSeoConfig } from 'ngx-seo-kit';

export default defineSeoConfig({
  siteUrl: 'https://example.com',
  metadata: {
    title: 'Example',
    description: 'Example Angular application',
    image: 'https://example.com/og-image.png',
  },
  sitemap: {
    routes: ['/', '/about', '/contact'],
    output: 'public/sitemap.xml',
    stylesheet: true,
    exclude: ['/admin'],
  },
});
```

Generate the SEO files:

```bash
npx ngx-seo-kit generate
```

To validate the output and optionally run the Angular build:

```bash
npx ngx-seo-kit build
npx ngx-seo-kit build --strict
npx ngx-seo-kit build --angular
```

## 🔌 CLI

Run the CLI without a command to open the interactive menu:

```bash
npx ngx-seo-kit
```

To use the same workflow in a browser tab:

```bash
npx ngx-seo-kit --gui
```

The terminal remains the command runner; the browser collects and validates
answers, then the existing CLI operation continues and prints its normal output.

Available commands:

```text
generate    Generate sitemap.xml and robots.txt
build       Generate and validate SEO files; optionally run ng build
check       Validate SEO config, metadata and JSON-LD without writing files
init        Create an SEO config interactively
analytics   Install Google Analytics in an Angular index.html
metadata    Install Open Graph and Schema.org metadata
status      Show Angular version, SSR and prerender status
version     Print the installed version
update      Install the latest version
```

## 🧩 Angular runtime metadata

Install the provider once from `app.config.ts`:

```ts
import { ApplicationConfig } from '@angular/core';
import { provideNgxSeo } from 'ngx-seo-kit/angular';
import seoConfig from '../../seo.config';

export const appConfig: ApplicationConfig = {
  providers: [provideNgxSeo(seoConfig)],
};
```

Page-level SEO data can live in Angular route definitions. Child routes override
parent routes, while missing fields fall back to global metadata:

```ts
{
  path: 'products',
  data: {
    seo: {
      title: 'Products',
      description: 'Browse our products',
      robots: ['index', 'follow'],
      twitterCard: 'summary_large_image',
    },
  },
}
```

## 🗺️ Route discovery

Discover runtime routes through an Angular route-export test:

```ts
import { defineSeoConfig, discoverRoutes } from 'ngx-seo-kit';

export default defineSeoConfig({
  siteUrl: 'https://example.com',
  sitemap: { routes: await discoverRoutes() },
});
```

If routes are already imported, convert them directly:

```ts
import { routesToPaths } from 'ngx-seo-kit';
import { routes } from './src/app/app.routes';

const paths = routesToPaths(routes);
```

Redirects, wildcards, parameterized paths, and routes without a component are
excluded because they are not concrete sitemap URLs.

## 🧱 Build integration

Generate SEO files before the Angular build so they are copied to the final
application output:

```json
{
  "scripts": {
    "build": "ngx-seo-kit generate && ng build"
  }
}
```

## 📚 Documentation

Read the full documentation at
[ngx-seo-kit.cesurpolat.dev](https://ngx-seo-kit.cesurpolat.dev/).

- [Getting started](https://ngx-seo-kit.cesurpolat.dev/guide/getting-started)
- [Configuration](https://ngx-seo-kit.cesurpolat.dev/guide/configuration)
- [Metadata and Angular runtime](https://ngx-seo-kit.cesurpolat.dev/guide/metadata)
- [API reference](https://ngx-seo-kit.cesurpolat.dev/guide/api)
- [CLI guide](https://ngx-seo-kit.cesurpolat.dev/cli)
- [Roadmap](ROADMAP.md)

Build the static documentation site locally:

```bash
npm run docs:dev
```

## 🛠️ Development

```bash
npm install
npm test
npm run docs:build
```

## 📄 License

MIT

## Localized pages and translation editor

Open **Languages & translations** in the interactive CLI.

- **Select provider** offers npm installation for missing packages. Declining leaves the current selection unchanged. Installation alone does not configure Angular. Set `metadata.i18n.provider` to `none`, `ngx-translate`, `transloco` or `angular-localize` for a persistent default.
- **Supported languages** uses Space to toggle languages and Enter to select a source. The CLI stores the list, source first, in `.ngx-seo-kit/languages.json`. These preferences apply to the CLI catalog commands. Configure routes separately for SEO. Deselecting a language keeps its catalog.
- **Extract** merges SEO and in-page translation keys. **Edit translations** opens the terminal or side-by-side editor.
- **Translate** fills blank targets that have source text. Choose a method, then search the model catalog for OpenRouter, OpenAI or Gemini, or enter a model ID. DeepL exposes a translation mode. The confirmation shows the selected method and model before sending any catalog text. If a request fails, completed translations are saved so you can retry the remaining ones.

| Method | Environment variables |
| --- | --- |
| DeepL | DEEPL_API_KEY |
| OpenRouter | OPENROUTER_API_KEY (optional default: OPENROUTER_MODEL) |
| OpenAI API | OPENAI_API_KEY (optional default: OPENAI_MODEL) |
| Gemini API | GEMINI_API_KEY (optional default: GEMINI_MODEL) |

**MCP** and **AI Skill** prepare a local task in `.ngx-seo-kit/translation-job.json`. This file contains source text. Review before sharing. Ask your connected coding agent to call `get_translation_job` or read the task with the project skill, then apply it with its workspace editor. Existing skills are preserved. The CLI does not start a separate AI agent.

### Extract visible UI text

In the terminal choose **Languages & translations ? Extract ? Include visible UI text**, or run:

```sh
npx ngx-seo-kit i18n extract --ui-text
```

This includes static text nodes from HTML templates and literal inline Angular component templates under src. The CLI prints the generated key and source location, seeds the source catalog and adds blank target values. Then use **Translate** to process those values via the same API or agent flow.

Generated keys start with ui. They remain stable across line changes. Changing the text creates a new key so an old translation is never reused for new wording. Existing catalog entries are retained. Inline markup stays in the template. For example, a line break or emphasis separates the adjacent text into individual records.

The scan skips text already marked for translation, Angular expressions, hidden elements, code blocks, and script or style content. It reads text inside elements. Titles declared as attributes, placeholders and text generated at runtime use the normal explicit translation bindings. Use the printed keys with the Angular translation provider when wiring the template.

### In-page translations

Use the same catalogs for component messages and SEO text. For ngx-translate or Transloco, put the original text in the source locale JSON and reference its key in the template. For a plain-text ngx-translate directive, the CLI also seeds an empty source entry from the element text.

```html
<h1 translate="home.title">Choose your earbuds</h1>
<p>{{ 'home.description' | translate }}</p>
```

The extractor also reads plain Angular i18n elements with custom IDs and static `$localize` messages with custom IDs. Complex ICU messages and interpolated Angular i18n templates should go through Angular?s extractor. Existing Angular JSON translation envelopes are preserved.

The CLI looks for i18n, public/i18n, then src/assets/i18n. Set metadata.i18n.catalogDir to match your Angular loader if you use a different directory. Catalogs may contain dotted keys or nested objects. Your Angular provider continues to render the page text from those files.

### Localized SEO routes

Add a page group for each set of translated routes in your SEO config.

```ts
export default {
  siteUrl: 'https://example.com',
  sitemap: { routes: ['/en', '/tr'] },
  metadata: {
    title: 'Home',
    i18n: {
      defaultLocale: 'en',
      locales: ['en', 'tr'],
      pages: { home: { en: '/en', tr: '/tr' } },
    },
  },
};
```

Use a root origin, canonical locale codes and absolute paths without trailing slashes except for root. Each group must include every locale exactly once. The default locale supplies x-default.

1. Run `npx ngx-seo-kit i18n extract` from the project root. This merges static keys from src HTML and TS into flat i18n/LOCALE.json files. Supported patterns include translate and transloco pipes, literal .instant() and .translate() calls, and Angular explicit @@ IDs. Add dynamic keys manually. Nested JSON catalogs retain their existing layout.
2. Run `npx ngx-seo-kit i18n --gui` or select **Edit translations** in Webquirer. Save the table to update the catalogs. Run `npx ngx-seo-kit check` to find empty or missing strings.
3. Import the generated JSON files as en and tr in your Angular app. Pass the same metadata to the runtime with `i18n: { ...metadata.i18n, catalogs: { en, tr } }`. The runtime reads seo.home.title and seo.home.description on navigation. Sitemap generation uses the page groups independently of the text catalogs.

## Local branches

Use one entry per location in metadata.jsonLd. Reusing an @id with conflicting name, address or phone data fails check. The same name and address must have a consistent phone number.

```ts
import { createLocalBusinessJsonLd } from 'ngx-seo-kit';

const branch = createLocalBusinessJsonLd({
  '@id': 'https://example.com/#izmir',
  name: 'Example', telephone: '+90 232 555 0100',
  address: { '@type': 'PostalAddress', streetAddress: '1 Main Street',
    addressLocality: 'Izmir', postalCode: '35000', addressCountry: 'TR' },
  geo: { '@type': 'GeoCoordinates', latitude: 38.42, longitude: 27.14 },
  openingHours: 'Mo-Fr 09:00-17:00', areaServed: 'Izmir',
});
```
