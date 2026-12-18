import { menuState } from './menu-state.js';
import type { CliOptions } from './options.js';
import select from '@inquirer/select';
import process from 'node:process';
import type { PackageUpdate } from './package-manager.js';

export type MenuAction =
  | 'gui'
  | 'translations'
  | 'generate'
  | 'audit'
  | 'skill'
  | 'analytics'
  | 'metadata'
  | 'status'
  | 'update'
  | 'exit';

export async function runMainMenu(packageUpdate: PackageUpdate | undefined, options: CliOptions, path?: string): Promise<MenuAction> {
  const state = await menuState(options, path);
  printBrand(packageUpdate);
  return select<MenuAction>({
    message: 'What would you like to do?',
    choices: [
      {
        name: 'Continue in browser',
        value: 'gui',
        description: 'Open the same ngx-seo-kit workflow in a browser tab.',
      },
      {
        name: state.generate,
        value: 'generate',
        description: 'Create search-engine files from your config. Direct command: npx ngx-seo-kit generate',
      },
      {
        name: 'Run SEO & Performance Audit (score 0-100)',
        value: 'audit',
        description: 'Audit build output (--dir) or live URL (--url) with optional Lighthouse/PSI & SEO Drift.',
      },
      {
        name: 'Languages & translations',
        value: 'translations',
        description: state.config?.metadata?.i18n
          ? 'Edit translations in the terminal, extract keys or open the browser editor.'
          : 'View the current locale and multilingual setup steps.',
      },
      ...(state.agent ? [{
        name: state.agent,
        value: 'skill' as const,
        description: state.skill ? 'Print MCP snippets without replacing SKILL.md.' : 'Install the project skill and print MCP snippets.',
      }] : []),
      {
        name: state.analytics,
        value: 'analytics',
        description: 'Install a Google tag in the Angular app. Direct command: npx ngx-seo-kit analytics',
      },
      {
        name: state.metadata,
        value: 'metadata',
        description: 'Install global social and structured metadata. Direct command: npx ngx-seo-kit metadata',
      },
      {
        name: 'Check Angular project status',
        value: 'status',
        description: 'Show Angular version and SSR/prerender configuration.',
      },
      ...(packageUpdate ? [{
        name: `Update ngx-seo-kit (${packageUpdate.currentVersion} â†’ ${packageUpdate.latestVersion})`,
        value: 'update' as const,
        description: 'Install the latest published ngx-seo-kit version.',
      }] : []),
      { name: 'Exit', value: 'exit', description: 'Close ngx-seo-kit without making any changes.' },
    ],
  });
}

function printBrand(packageUpdate?: PackageUpdate): void {
  const useColor = process.stdout.isTTY && !('NO_COLOR' in process.env);
  const colors = useColor
    ? [
        '\u001b[38;2;168;85;247m',
        '\u001b[38;2;217;70;239m',
        '\u001b[38;2;236;72;153m',
        '\u001b[38;2;34;211;238m',
        '\u001b[38;2;6;182;212m',
      ]
    : ['', '', '', '', ''];
  const accent = useColor ? '\u001b[38;2;250;204;21m' : '';
  const bold = useColor ? '\u001b[1m' : '';
  const reset = useColor ? '\u001b[0m' : '';
  const bannerLines = [
    ' _ __   __ _ __  __     ___  ___  ___        _  ___ _',
    "| '_ \\ / _` |\\ \\/ /    / __|/ _ \\/ _ \\      | |/ (_) |_",
    '| | | | (_| | >  <     \\__ \\  __/ (_) |     |   <| |  _|',
    '|_| |_|\\__, |/_/\\_\\    |___/\\___|\\___/      |_|\\_\\_|\\__|',
    '       |___/',
  ];
  const banner = bannerLines.map((line, index) => `${colors[index]}${line}`).join('\n');
  console.log(`\n${bold}${banner}${reset}\n${accent}${bold}             Angular SEO tooling${reset}\n`);
  if (packageUpdate) {
    console.warn(
      `  Update available: ngx-seo-kit ${packageUpdate.currentVersion} â†’ ${packageUpdate.latestVersion}\n` +
        '  Run: npm install -D ngx-seo-kit@latest\n',
    );
  }
}
