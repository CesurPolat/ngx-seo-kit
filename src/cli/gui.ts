import { commandResults, resultValue } from './command-results.js';
import type { CommandResult } from './terminal.js';
import type { AuditReport } from '../audit/types.js';
import { auditResults, nextAuditView } from './audit-results.js';
import { inquireWizard, type WebquirerQuestion } from '@cesur_polat/webquirer';
import { normalizeGoogleTagId } from '../analytics/google-tag.js';
import { menuState, type MenuState } from './menu-state.js';
import { validateAbsoluteHttpUrl } from './feature-setup.js';
import { validateSiteUrl } from './setup.js';
import type { CliOptions, Command } from './options.js';
import type { PackageUpdate } from './package-manager.js';

type GuiAnswers = Record<string, unknown>;
type ExecuteGuiCommand = (command: Command, answers: GuiAnswers) => Promise<void | CommandResult | AuditReport>;

export async function runGuiFlow(
  options: CliOptions,
  packageUpdate: PackageUpdate | undefined,
  execute: ExecuteGuiCommand,
  requestedConfigPath?: string,
  browser: { open?: boolean; onOpen?: (url: string) => void } = {},
): Promise<void> {
  let state = await menuState(options, requestedConfigPath);
  let pending: Command | undefined;
  let choosingLanguage = false;
  let running = false;
  let retry: WebquirerQuestion[] | undefined;
  let result: CommandResult | undefined;
  let report: AuditReport | undefined;
  let view = 'overview';
  async function refreshMenu(message = '') {
    state = await menuState(options, requestedConfigPath);
    return { title: 'ngx-seo-kit', questions: [mainMenuQuestion(packageUpdate, state, message)] };
  }

  await inquireWizard({
    ...browser,
    title: 'ngx-seo-kit',
    questions: [mainMenuQuestion(packageUpdate, state)],
    next: async ({ answers }) => {
      if (running) throw Error('An operation is already running.');
      running = true;
      try {
        if (retry && pending) {
          const questions = retry;
          retry = undefined;
          if (answers.recovery === 'edit') return { title: titleFor(pending), questions };
          pending = undefined;
          return refreshMenu();
        }
        if (result) {
          if (answers.resultView === 'back') return commandResults(result);
          if (answers.resultView !== 'menu') return resultValue(result, Number(answers.resultView));
          result = undefined;
          return refreshMenu();
        }
        if (report) {
          view = nextAuditView(report, view, String(answers.auditView));
          if (view !== 'menu') return auditResults(report, view);
          report = undefined;
          return refreshMenu();
        }
        if (choosingLanguage) {
          choosingLanguage = false;
          const language = String(answers.language);
          if (language === 'menu') return refreshMenu();
          try {
            await (await import('./i18n.js')).runI18n(true, requestedConfigPath, language);
            return refreshMenu('Translation editor opened in a separate tab.');
          } catch (error) {
            result = { title: 'Translation editor unavailable', details: ['Error: ' + String(error)] };
            return commandResults(result);
          }
        }
        const action = pending ?? String(answers.action) as Command | 'translations' | 'exit';
        if (action === 'exit') return { done: true };
        let message = '';
        try {
          if (action === 'translations') {
            const languages = state.config?.metadata?.i18n;
            if (!languages) {
              result = { title: 'Language setup', details: [
                'Current locale: ' + (state.config?.metadata?.locale ?? 'Not set'),
                'Configuration: Set metadata.i18n in your SEO config with defaultLocale, locales and pages.',
                'Example: { "defaultLocale": "en", "locales": ["en", "tr"], "pages": { "home": { "en": "/", "tr": "/tr" } } }',
                'Routes: Include each translated page in sitemap.routes and implement those routes in Angular.',
                'Next step: Run npx ngx-seo-kit i18n extract and restart the GUI.',
              ] };
              return commandResults(result);
            }
            choosingLanguage = true;
            return {
              title: 'Languages & translations',
              questions: [{
                name: 'language', type: 'select' as const, message: 'Select language to edit',
                default: '*', required: true,
                choices: [
                  { name: 'All languages side by side', value: '*' },
                  ...languages.locales.map(locale => ({
                    name: locale + (locale === languages.defaultLocale ? ' (default)' : ''), value: locale,
                  })),
                  { name: 'Back to main menu', value: 'menu' },
                ],
              }],
            };
          } else {
            if (!pending) {
              const questions = questionsFor(action, options, state);
              if (questions.length) {
                pending = action;
                return { title: titleFor(action), questions };
              }
            }
            const summary = await execute(action, answers);
            if (action === 'update') packageUpdate = undefined;
            if (typeof summary === 'object') {
              pending = undefined;
              if ('details' in summary) {
                result = summary;
                return commandResults(result);
              }
              report = summary;
              view = 'overview';
              return auditResults(report);
            }
            message = action + ' finished.';
          }
        } catch (error) {
          message = error instanceof Error ? error.message : String(error);
          if (pending) {
            retry = questionsFor(pending, options, state).map(question => {
              const value = answers[question.name];
              return typeof value === 'string' || typeof value === 'boolean'
                ? { ...question, default: value } : question;
            });
            return {
              title: titleFor(pending) + ' | Action failed',
              questions: [{
                type: 'select' as const, presentation: 'buttons' as const, name: 'recovery', message,
                default: 'edit', choices: [
                  { name: 'Edit and retry', value: 'edit', description: 'Review your previous answers before submitting again.' },
                  { name: 'Back to main menu', value: 'menu' },
                ],
              }],
            };
          }
          result = { title: 'Action failed', details: ['Error: ' + message] };
          return commandResults(result);
        }
        pending = undefined;
        return refreshMenu(message);
      } finally {
        running = false;
      }
    },
  });
}

function mainMenuQuestion(packageUpdate: PackageUpdate | undefined, state: MenuState, message = '') {
  const choices = [
    { name: state.generate, value: 'generate', description: 'Create sitemap.xml and robots.txt.' },
    { name: 'Run SEO & Performance Audit', value: 'audit', description: 'Audit a live URL or local build.' },
    ...(state.agent ? [{ name: state.agent, value: 'skill', description: 'View the skill path and copy MCP configuration.' }] : []),
    { name: 'Languages & translations', value: 'translations', description: state.config?.metadata?.i18n
      ? 'Select a language or edit all translations side by side.' : 'View the current locale and multilingual setup steps.' },
    ...(state.configured ? [
      { name: 'Check SEO configuration', value: 'check', description: 'Validate routes and metadata without writing files.' },
      { name: 'Build and validate SEO', value: 'build', description: 'Generate SEO files and check the output.' },
    ] : []),
    ...(!state.configured ? [{ name: 'Create SEO configuration', value: 'init', description: 'Create seo.config.ts through a guided setup.' }] : []),
    { name: state.analytics, value: 'analytics', description: 'Configure the Google tag in the Angular index file.' },
    { name: state.metadata, value: 'metadata', description: 'Write social and structured metadata to the Angular index file.' },
    { name: 'Check Angular project status', value: 'status', description: 'Inspect Angular SSR and prerender configuration.' },
    ...(packageUpdate ? [{ name: 'Update ngx-seo-kit to ' + packageUpdate.latestVersion, value: 'update', description: 'Install the latest published version.' }] : []),
    { name: 'Exit', value: 'exit', description: 'Close ngx-seo-kit.' },
  ] as const;
  return { type: 'select' as const, presentation: 'buttons' as const, name: 'action', message: message ? message + ' What next?' : 'What would you like to do?', choices, required: true };
}

function questionsFor(action: Command, options: CliOptions, state: MenuState) {
  const needsConfig = !state.configured && action === 'generate';
  const meta = state.config?.metadata;
  if (action === 'audit') return [
    { name: 'auditUrl', message: 'Live URL (clear for local build)', default: state.config?.siteUrl ?? '', validate: optionalUrl },
  ];
  if (action === 'init' || needsConfig) {
    return [
      { name: 'siteUrl', message: 'Site URL', default: 'https://example.com', required: true, validate: validateSiteUrl },
      { name: 'output', message: 'Sitemap output path', default: options.output ?? 'public/sitemap.xml', required: true, validate: nonEmpty },
      { name: 'exclude', message: 'Excluded routes (comma separated)' },
      { type: 'confirm' as const, name: 'create', message: 'Create configuration without routes?', default: true },
    ];
  }
  if (action === 'analytics') {
    return [
      { name: 'tagId', message: 'Google Analytics measurement ID', default: options.tagId ?? state.tagId ?? '', required: true, validate: (value: string) => { try { normalizeGoogleTagId(value); return true; } catch (error) { return error instanceof Error ? error.message : 'Enter a valid measurement ID.'; } } },
      { name: 'index', message: 'Angular index file (optional)', default: options.index ?? '' },
    ];
  }
  if (action === 'metadata') {
    return [
      { name: 'url', message: 'Canonical site URL', default: state.config?.siteUrl ?? 'https://example.com', required: true, validate: validateAbsoluteHttpUrl },
      { name: 'title', message: 'Open Graph title', default: meta?.title ?? '', required: true, validate: nonEmpty },
      { name: 'description', message: 'Open Graph description', default: meta?.description ?? '', required: true, validate: nonEmpty },
      { name: 'image', message: 'Social image URL', default: meta?.image ?? 'https://example.com/og-image.png', required: true, validate: validateAbsoluteHttpUrl },
      { name: 'siteName', message: 'Site name', default: meta?.siteName ?? '' },
      { name: 'locale', message: 'Open Graph locale', default: meta?.locale ?? 'en_US', validate: (value: string) => /^[a-z]{2}_[A-Z]{2}$/.test(value.trim()) || 'Use a locale like en_US or tr_TR.' },
      { name: 'canonical', message: 'Page canonical URL (optional)', default: meta?.canonical ?? '', validate: optionalUrl },
      { type: 'select' as const, name: 'twitterCard', message: 'Twitter/X card type', choices: ['summary', 'summary_large_image', 'app', 'player'], default: meta?.twitterCard ?? 'summary_large_image' },
      { name: 'robots', message: 'Robots directives (optional)', default: typeof meta?.robots === 'string' ? meta.robots : meta?.robots?.join(', ') ?? '' },
      { type: 'input' as const, name: 'jsonLd', message: 'Additional JSON-LD JSON (optional)', default: meta?.jsonLd ? JSON.stringify(meta.jsonLd) : '' },
      { name: 'index', message: 'Angular index file (optional)', default: options.index ?? '' },
    ];
  }
  return [];
}

function titleFor(action: Command): string {
  return ({ audit: 'SEO & Performance Audit', init: 'Create SEO configuration', generate: 'Create SEO configuration', analytics: 'Google Analytics', metadata: 'Open Graph & Schema' } as Record<string, string>)[action] ?? 'ngx-seo-kit';
}

function nonEmpty(value: string): true | string {
  return value.trim().length > 0 || 'This value cannot be empty.';
}

function optionalUrl(value: string): true | string {
  return !value.trim() || validateAbsoluteHttpUrl(value);
}
