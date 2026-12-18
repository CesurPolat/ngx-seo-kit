import input from '@inquirer/input';
import select from '@inquirer/select';
import { validateConfig } from './config.js';
import { catalogs, catalogSettings, detectProviders, editCatalogs, saveExtraction } from './i18n.js';
import { chooseLocales, installProvider, loadLocales } from './language-settings.js';
import { runTranslation } from './translation.js';
import type { SeoI18n } from '../languages.js';
import { menuState } from './menu-state.js';
import type { CliOptions } from './options.js';
type Provider = NonNullable<SeoI18n['provider']>;
const labels: Record<Provider, string> = {
  none: 'None',
  'ngx-translate': '@ngx-translate',
  transloco: '@jsverse/transloco',
  'angular-localize': '@angular/localize',
};

export async function runLanguageMenu(options: CliOptions, path?: string) {
  const { config, configured } = await menuState(options, path);
  if (configured && !config) throw Error('Cannot load SEO config. Run ngx-seo-kit check for details.');
  if (config?.metadata?.i18n) validateConfig(config, path ?? 'SEO config');
  const languages = config?.metadata?.i18n;
  let locales = await loadLocales(languages, config?.metadata?.locale);
  const detected = await detectProviders(process.cwd());
  let provider = languages?.provider ?? (detected.length > 1 ? undefined : detected[0] ?? 'none');
  while (true) {
    const action = await select({
      message: 'Languages & translations',
      choices: [
        { name: 'Select provider (' + (provider ? labels[provider] : 'multiple detected') + ')', value: 'provider',
          description: 'Select a provider or approve installation of a missing package.' },
        { name: 'Supported languages (' + locales.join(', ') + ')', value: 'languages' },
        { name: 'Extract', value: 'extract', description: 'Extract marked translation keys or text visible in the UI.' },
        { name: 'Translate', value: 'translate' },
        { name: 'Edit translations', value: 'edit', description: 'Choose a language and edit its translations.' },
        { name: 'Back to main menu', value: 'back' },
      ],
    });
    if (action === 'back') return;
    if (action === 'languages') {
      locales = await chooseLocales(locales, languages?.locales);
      continue;
    }
    if (action === 'provider' || !provider) {
      const choice = await select<Provider | 'back'>({
        message: 'Select provider',
        default: provider ?? detected[0]!,
        choices: [
          ...(Object.keys(labels) as Provider[]).map(value => ({
            name: labels[value] + (value !== 'none' && !detected.includes(value) ? ' (not installed)' : ''), value,
          })),
          { name: 'Back', value: 'back' },
        ],
      });
      if (choice === 'back') continue;
      if (choice !== 'none' && !detected.includes(choice)) {
        try {
          if (!await installProvider(choice)) continue;
          detected.push(choice);
        } catch (error) { console.error(String(error)); continue; }
      }
      provider = choice;
      if (action === 'provider') continue;
    }
    const settings = { ...catalogSettings(config?.metadata, locales), provider };
    if (action === 'translate') {
      try { await runTranslation(await catalogs(process.cwd(), settings), settings.defaultLocale); }
      catch (error) { console.error(String(error)); }
      continue;
    }
    if (action === 'extract') {
      const scope = await select({
        message: 'Extract | Choose source',
        choices: [
          { name: 'Marked translation keys', value: 'marked' },
          { name: 'Include visible UI text', value: 'ui' },
          { name: 'Back', value: 'back' },
        ],
      });
      if (scope === 'back') continue;
      const includeUiText = scope === 'ui';
      try {
        const model = await catalogs(process.cwd(), { ...settings, includeUiText });
        await saveExtraction(model, includeUiText);
      } catch (error) { console.error(String(error)); }
    } else {
      await translate(settings);
    }
  }
}

async function translate(languages: SeoI18n) {
  while (true) {
    const locale = await select({
      message: 'Edit translations | Select language',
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
        console.log('Saved ' + model.directory + '/' + locale + '.json');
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
