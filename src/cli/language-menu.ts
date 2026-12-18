import input from '@inquirer/input';
import select from '@inquirer/select';
import { validateConfig } from './config.js';
import { catalogs, runI18n } from './i18n.js';
import { languageSetup } from './language-setup.js';
import { menuState } from './menu-state.js';
import type { CliOptions } from './options.js';
import { waitForKeypress } from './terminal.js';

export async function runLanguageMenu(options: CliOptions, path?: string) {
  const { config, configured } = await menuState(options, path);
  if (!config?.metadata?.i18n) {
    if (configured && !config) throw Error('Cannot load SEO config. Run ngx-seo-kit check for details.');
    const setup = languageSetup(config?.metadata?.locale);
    console.log([setup.title, ...setup.details].join('\n'));
    await waitForKeypress();
    return;
  }
  validateConfig(config, path ?? 'SEO config');
  const languages = config.metadata.i18n;
  while (true) {
    const locale = await select({
      message: 'Languages & translations',
      choices: [
        ...languages.locales.map(code => ({
          name: code + (code === languages.defaultLocale ? ' (default)' : ''), value: code,
        })),
        { name: 'All languages side by side (browser)', value: '*' },
        { name: 'Extract translation keys', value: 'extract' },
        { name: 'Back to main menu', value: 'menu' },
      ],
    });
    if (locale === 'menu') return;
    if (locale === '*' || locale === 'extract') {
      await runI18n(locale === '*', path);
      continue;
    }
    const model = await catalogs(process.cwd(), languages, locale);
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
