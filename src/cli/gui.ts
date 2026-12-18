import type { AuditReport } from '../audit/types.js';
import { auditResults, nextAuditView } from './audit-results.js';
import { inquireWizard } from '@cesur_polat/webquirer';
import { normalizeGoogleTagId } from '../analytics/google-tag.js';
import { menuState, type MenuState } from './menu-state.js';
import { validateAbsoluteHttpUrl } from './feature-setup.js';
import { validateSiteUrl } from './setup.js';
import type { CliOptions, Command } from './options.js';
import type { PackageUpdate } from './package-manager.js';

type GuiAnswers = Record<string, unknown>;
type ExecuteGuiCommand = (command: Command, answers: GuiAnswers) => Promise<void | string | AuditReport>;

export async function runGuiFlow(
  options: CliOptions,
  packageUpdate: PackageUpdate | undefined,
  execute: ExecuteGuiCommand,
  requestedConfigPath?: string,
  browser: { open?: boolean; onOpen?: (url: string) => void } = {},
): Promise<void> {
  let state = await menuState(options, requestedConfigPath);
  let pending: Command | undefined;
  let running = false;
  let report: AuditReport | undefined;
  let view = 'overview';
  await inquireWizard({
    ...browser,
    title: 'ngx-seo-kit',
    questions: [mainMenuQuestion(packageUpdate, state)],
    next: async ({ answers }) => {
      if (running) throw Error('An operation is already running.');
      running = true;
      try {
        if (report) {
          view = nextAuditView(report, view, String(answers.auditView));
          if (view !== 'menu') return auditResults(report, view);
          report = undefined;
          state = await menuState(options, requestedConfigPath);
          return { title: 'ngx-seo-kit', questions: [mainMenuQuestion(packageUpdate, state)] };
        }
        const action = pending ?? String(answers.action) as Command | 'translations' | 'exit';
        if (action === 'exit') return { done: true };
        let message = 'See terminal for details.';
        try {
          if (action === 'translations') {
            await (await import('./i18n.js')).runI18n(true, requestedConfigPath);
            message = 'Translation editor opened in a separate tab.';
          } else {
            if (!pending) {
              const questions = questionsFor(action, options, state);
              if (questions.length) {
                pending = action;
                return { title: titleFor(action), questions };
              }
            }
            const summary = await execute(action, answers);
            if (action === 'update') return { done: true };
            if (typeof summary === 'object') {
              pending = undefined;
              report = summary;
              view = 'overview';
              return auditResults(report);
            }
            message = (summary || action + ' finished.') + ' See terminal for details.';
          }
        } catch (error) {
          message = error instanceof Error ? error.message : String(error);
        }
        pending = undefined;
        state = await menuState(options, requestedConfigPath);
        return { title: 'ngx-seo-kit', questions: [mainMenuQuestion(packageUpdate, state, message)] };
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
    ...(state.agent ? [{ name: state.agent, value: 'skill', description: 'Print MCP setup instructions in the terminal.' }] : []),
    ...(state.config?.metadata?.i18n ? [{ name: 'Edit translations', value: 'translations', description: 'Open the translation editor.' }] : []),
    { name: 'Build and validate SEO', value: 'build', description: 'Validate SEO output and optionally run Angular build.' },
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
  const needsConfig = !state.configured && (action === 'generate' || action === 'build');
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
      { name: 'tagId', message: 'Google Analytics measurement ID', required: true, validate: (value: string) => { try { normalizeGoogleTagId(value); return true; } catch (error) { return error instanceof Error ? error.message : 'Enter a valid measurement ID.'; } } },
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
      { name: 'robots', message: 'Robots directives (optional)', default: '' },
      { type: 'input' as const, name: 'jsonLd', message: 'Additional JSON-LD JSON (optional)', default: meta?.jsonLd ? JSON.stringify(meta.jsonLd) : '' },
      { name: 'index', message: 'Angular index file (optional)', default: options.index ?? '' },
    ];
  }
  return [];
}

function titleFor(action: Command): string {
  return ({ init: 'Create SEO configuration', analytics: 'Set up Google Analytics', metadata: 'Set up Open Graph & Schema' } as Record<string, string>)[action] ?? 'ngx-seo-kit';
}

function nonEmpty(value: string): true | string {
  return value.trim().length > 0 || 'This value cannot be empty.';
}

function optionalUrl(value: string): true | string {
  return !value.trim() || validateAbsoluteHttpUrl(value);
}
