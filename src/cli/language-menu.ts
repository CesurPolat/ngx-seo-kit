import input from '@inquirer/input';
import select from '@inquirer/select';
import { validateConfig } from './config.js';
import { catalogs, detectProviders, editCatalogs } from './i18n.js';
import { languageIndex, type SeoI18n } from '../languages.js';
import { menuState } from './menu-state.js';
import type { CliOptions } from './options.js';
type Provider = NonNullable<SeoI18n['provider']>;
const labels: Record<Provider, string> = {
  none: 'None',
  'ngx-translate': '@ngx-translate',
  transloco: '@jsverse/transloco',
  'angular-localize': '@angular/localize',
};

function catalogLocales(value: string): SeoI18n {
  const locales = value.split(',').map(code => code.trim().replaceAll('_', '-'));
  const config = { locales, defaultLocale: locales[0] ?? '', pages: {} };
  languageIndex(config, 'https://example.com');
  return config;
}


export async function runLanguageMenu(options: CliOptions, path?: string) {
  const { config, configured } = await menuState(options, path);
  if (configured && !config) throw Error('Cannot load SEO config. Run ngx-seo-kit check for details.');
  if (config?.metadata?.i18n) validateConfig(config, path ?? 'SEO config');
  let languages = config?.metadata?.i18n;
  const detected = await detectProviders(process.cwd());
  let provider = languages?.provider ?? (detected.length > 1 ? undefined : detected[0] ?? 'none');
  const available = new Set<Provider>(['none', ...detected]);
  if (provider) available.add(provider);
  while (true) {
    const action = await select({
      message: 'Languages & translations',
      choices: [
        { name: 'Select provider (' + (provider ? labels[provider] : 'multiple detected') + ')', value: 'provider',
          description: detected.length ? 'Choose a project provider or None for catalogs only.' : 'No translation package detected. Only SEO and catalog keys are available.' },
        { name: 'Extract', value: 'extract', description: 'Merge static keys into i18n/*.json without replacing translated values.' },
        { name: 'Translate', value: 'translate', description: 'Choose a language and edit its translations.' },
        { name: 'Back to main menu', value: 'back' },
      ],
    });
    if (action === 'back') return;
    if (action === 'provider' || !provider) {
      const choice = await select<Provider | 'back'>({
        message: 'Select provider',
        default: provider ?? detected[0]!,
        choices: [
          ...[...available].map(value => ({ name: labels[value], value })),
          { name: 'Back', value: 'back' },
        ],
      });
      if (choice === 'back') continue;
      provider = choice;
      if (action === 'provider') continue;
    }
    if (!languages) {
      const value = await input({
        message: 'Catalog locales, default first (comma separated, e.g. en-US,tr-TR). Type back to return',
        default: config?.metadata?.locale?.replaceAll('_', '-') ?? '',
        validate: text => {
          if (text.trim() === 'back') return true;
          try { catalogLocales(text); return true; }
          catch { return 'Enter distinct locale codes such as en-US,tr-TR.'; }
        },
      });
      if (value.trim() === 'back') continue;
      languages = catalogLocales(value);
      console.log('Catalogs only. Configure metadata.i18n for localized SEO routes.');
    }
    const settings = { ...languages, provider };
    if (action === 'extract') {
      const model = await catalogs(process.cwd(), settings);
      if (model.keys.size) await model.save();
      console.log('Extracted ' + model.keys.size + ' keys per locale. Missing translations: ' + model.missing.length);
    } else {
      await translate(settings);
    }
  }
}

async function translate(languages: SeoI18n) {
  while (true) {
    const locale = await select({
      message: 'Translate | Select language',
      choices: [
        ...languages.locales.map(code => ({
          name: code + (code === languages.defaultLocale ? ' (default)' : ''), value: code,
        })),
        { name: 'All languages side by side (browser)', value: '*' },
        { name: 'Back to Languages & translations', value: 'menu' },
      ],
    });
    if (locale === 'menu') return;
    if (locale === '*') {
      await editCatalogs(await catalogs(process.cwd(), languages));
      return;
      continue;
    }
    const model = await catalogs(process.cwd(), languages, locale);
    if (!model.keys.size) {
      console.log('No keys found. Check the provider and source files.');
      return;
    }
    const data = model.files.get(locale)!;
    let changed = false;
    while (true) {
      const key = await select({
        message: locale + ' | Select a translation to edit',
        choices: [
          ...(changed ? [{ name: 'Save changes', value: -1 }] : []),
          { name: changed ? 'Discard changes and go back' : 'Back to languages', value: -2 },
          ...[...model.keys].map((name, index) => ({name: name + ' | ' + (data[name] || '(missing)'), value: index})),
        ],
      });
      if (key === -2) break;
      if (key === -1) {
        await model.save();
        console.log('Saved i18n/' + locale + '.json');
        break;
      }
      const name = [...model.keys][key]!;
      const value = await input({ message: name, default: data[name] ?? '' });
      if (value !== data[name]) {
        data[name] = value;
        changed = true;
      }
    }
  }
}
