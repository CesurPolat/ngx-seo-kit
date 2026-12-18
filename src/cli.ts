#!/usr/bin/env node

import type { CommandResult } from './cli/terminal.js';
import type { AuditReport } from './audit/types.js';
import confirm from '@inquirer/confirm';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import {
  fileExists,
  findConfig,
  loadConfig,
  requireConfig,
  validateConfig,
} from './cli/config.js';
import { runAnalyticsSetup, runMetadataSetup } from './cli/feature-setup.js';
import { runAnalyticsSetupFromAnswers, runMetadataSetupFromAnswers } from './cli/feature-setup.js';
import { formatError } from './cli/errors.js';
import { runGuiFlow } from './cli/gui.js';
import { runMainMenu } from './cli/menu.js';
import { parseArguments, printHelp, type CliOptions } from './cli/options.js';
import {
  type PackageUpdate,
  findPackageUpdate,
  offerLocalInstallation,
  printPackageUpdateNotice,
  readPackageVersion,
  updatePackage,
} from './cli/package-manager.js';
import { runSetupFromAnswers, runSetupMenu, SetupCancelledError } from './cli/setup.js';
import {
  assertInteractiveTerminal,
  clearTerminal,
  isInteractiveTerminal,
  printCompletion,
  waitForKeypress,
} from './cli/terminal.js';
import { writeSitemap } from './sitemap-generation/index.js';
import { writeRobotsTxt } from './sitemap-generation/robots.js';
import { angularStatus } from './cli/command-results.js';
import { runSeoBuild } from './seo-build.js';
import { runSeoCheck } from './seo-check.js';
import { formatAuditReport, runSeoAudit, submitIndexNow } from './audit/index.js';
import { installAngularBuildHook } from './angular-builder.js';
import { startMcpStdioServer } from './mcp/index.js';
import { installAgentSkill } from './cli/skill-install.js';
import {
  confirmExternalAuditRequirements,
  promptInteractiveAuditOptions,
} from './cli/audit-prompts.js';

const DEFAULT_CONFIG_FILE = 'seo.config.ts';

async function main(): Promise<void> {
  if (process.argv[2] === 'i18n') {
    const args = process.argv.slice(3);
    const extract = args[0] === 'extract';
    if (!extract && !args.includes('--gui')) throw Error('Use i18n extract or i18n --gui');
    const includeUiText = extract && args.includes('--ui-text');
    const flags = parseArguments(extract ? args.slice(1).filter(arg => arg !== '--ui-text') : args);
    if (includeUiText && flags.gui) throw Error('Use --ui-text with catalog extraction.');
    return (await import('./cli/i18n.js')).runI18n(Boolean(flags.gui), flags.config, '*', includeUiText);
  }
  const options = parseArguments(process.argv.slice(2));

  if (options.help) {
    printHelp();
    return;
  }
  if (options.command === 'version') {
    console.log(await readPackageVersion());
    return;
  }
  if (options.command === 'update') {
    await updatePackage(undefined, true);
    return;
  }
  if (options.command === 'mcp') {
    const version = await readPackageVersion();
    await startMcpStdioServer({
      cwd: options.dir ? resolve(options.dir) : process.cwd(),
      version,
    });
    return;
  }

  await offerLocalInstallation();
  const packageUpdate = await findPackageUpdate();
  const requestedConfigPath = options.config ? resolve(options.config) : undefined;

  if (options.command) {
    printPackageUpdateNotice(packageUpdate);
    await runCommand(options.command, options, requestedConfigPath);
    return;
  }
  if (options.gui) {
    try {
      await runGuiFlow(options, packageUpdate, async (command, answers) => {
        if (command === 'update') {
          return updateFromBrowser(packageUpdate);
        }
        if (command === 'version') {
          console.log(await readPackageVersion());
          return;
        }
        return runCommand(command, { ...options, guiAnswers: answers }, requestedConfigPath);
      }, requestedConfigPath);
    } catch (error) {
      if (!isInteractiveTerminal()) throw error;
      console.error(`[error] ${formatError(error)}`);
      console.log('Returning to the terminal menu...');
      await runInteractiveMenu(packageUpdate, options, requestedConfigPath);
    }
    return;
  }
  if (!isInteractiveTerminal()) {
    printPackageUpdateNotice(packageUpdate);
    await runCommand('generate', options, requestedConfigPath);
    return;
  }

  await runInteractiveMenu(packageUpdate, options, requestedConfigPath);
}

async function updateFromBrowser(update: PackageUpdate | undefined): Promise<CommandResult> {
  if (!update) throw Error('No available update.');
  await updatePackage(update, false, false);
  return { title: 'Package updated', details: [
    'Installed: ngx-seo-kit ' + update.latestVersion,
    'Next step: Exit and run npx ngx-seo-kit --gui to load the new version.',
  ] };
}

async function runInteractiveMenu(
  packageUpdate: PackageUpdate | undefined,
  options: CliOptions,
  requestedConfigPath?: string,
): Promise<void> {
  while (true) {
    const action = await runMainMenu(packageUpdate, options, requestedConfigPath);
    if (action === 'exit') {
      console.log('Goodbye!');
      return;
    }

    try {
      if (action === 'translations') {
        await (await import('./cli/language-menu.js')).runLanguageMenu(options, requestedConfigPath);
        continue;
      }
      if (action === 'gui') {
        await runGuiFlow(options, packageUpdate, async (command, answers) => {
          if (command === 'update') {
            return updateFromBrowser(packageUpdate);
          }
          if (command === 'version') {
            console.log(await readPackageVersion());
            return;
          }
          return runCommand(command, { ...options, guiAnswers: answers }, requestedConfigPath);
        }, requestedConfigPath);
        continue;
      }
      if (action === 'update') {
        await updatePackage(packageUpdate);
        return;
      }
      await runCommand(action, options, requestedConfigPath);
      await waitForKeypress();
      clearTerminal();
      await new Promise<void>((resolve) => setImmediate(resolve));
    } catch (error) {
      if (isSetupCancellation(error)) {
        console.log('\nSetup cancelled.');
        continue;
      }
      console.error(`[error] ${formatError(error)}`);
      await waitForKeypress();
      clearTerminal();
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
}

async function runCommand(
  command: Exclude<NonNullable<CliOptions['command']>, 'update' | 'version'>,
  options: CliOptions,
  requestedConfigPath?: string,
): Promise<void | CommandResult | AuditReport> {
  if (command === 'hook') {
    if (isInteractiveTerminal() && !options.json) {
      const approved = await confirm({
        message: 'Add an opt-in "seo-build" target (ngx-seo-kit:build) to angular.json?',
        default: false,
      });
      if (!approved) {
        console.log('Cancelled. angular.json was not modified.');
        return;
      }
    }
    const result = await installAngularBuildHook({
      ...(options.strict ? { strict: true } : {}),
    });
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      printCompletion(`Angular build hook ${result.action}`, [
        `File: ${result.angularJsonPath}`,
        `Target: ng run ${result.project}:${result.targetName}`,
        `Delegates to: ${result.buildTarget}`,
      ]);
    }
    return;
  }
  if (command === 'skill') {
    const result = await installAgentSkill({
      preserveExisting: !options.command,
      ...(options.dir ? { targetDir: options.dir } : {}),
    });
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      printCompletion('Agent skill available', [
        `SKILL.md: ${result.skillPath}`,
      ]);
      console.log('\nAntigravity / Claude Code / Cursor (mcp_config.json):');
      console.log(result.mcpConfigJson);
      console.log('\nCodex CLI (~/.codex/config.toml):');
      console.log(result.codexConfigToml);
    }
    return { title: 'Agent skill and MCP configuration', details: [
      'Skill file: ' + result.skillPath,
      'MCP JSON: ' + result.mcpConfigJson,
      'Codex TOML: ' + result.codexConfigToml,
    ] };
  }
  if (command === 'indexnow') {
    if (!options.url || !options.key) {
      throw new Error('indexnow requires --url <https://...> and --key <8-128-char-key>.');
    }
    const parsed = new URL(options.url);
    const result = await submitIndexNow({
      host: parsed.host,
      key: options.key,
      urls: [options.url],
      ...(options.dryRun ? { dryRun: true } : {}),
    });
    if (options.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      printCompletion(
        result.dryRun
          ? 'IndexNow dry-run payload ready'
          : result.accepted
            ? 'IndexNow submission accepted'
            : 'IndexNow submission failed',
        [
          `Host: ${result.payload.host}`,
          `Key location: ${result.payload.keyLocation}`,
          `URLs: ${result.payload.urlList.length}`,
          ...(result.status !== undefined ? [`HTTP status: ${result.status}`] : []),
        ],
      );
    }
    if (!result.accepted) process.exitCode = 1;
    return;
  }
  if (command === 'audit') {
    if (options.guiAnswers) {
      const url = String(options.guiAnswers.auditUrl ?? '').trim();
      options = { ...options, ...(url ? { url } : {}) };
    }
    const rawOptions =
      !options.guiAnswers && !options.dir && !options.url && isInteractiveTerminal() && !options.json
        ? await promptInteractiveAuditOptions(requestedConfigPath)
        : await confirmExternalAuditRequirements(
            {
              ...(options.dir ? { dir: options.dir } : {}),
              ...(options.url ? { url: options.url } : {}),
              ...(options.minScore !== undefined ? { minScore: options.minScore } : {}),
              ...(options.strict ? { strict: true } : {}),
              ...(options.psi ? { psi: true } : {}),
              ...(options.psiKey ? { psiKey: options.psiKey } : {}),
              ...(options.lighthouse ? { lighthouse: true } : {}),
              ...(options.unlighthouse ? { unlighthouse: true } : {}),
              ...(options.baseline ? { baseline: true } : {}),
              ...(options.compare ? { compare: true } : {}),
            },
            Boolean(options.json),
          );
    const report = await runSeoAudit(rawOptions);
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatAuditReport(report));
    }
    if (!report.passed) process.exitCode = 1;
    return report;
  }
  if (command === 'check') {
    const report = await runSeoCheck({
      ...(requestedConfigPath ? { config: requestedConfigPath } : {}),
      ...(options.output ? { output: options.output } : {}),
      ...(options.strict ? { strict: true } : {}),
    });
    const title = report.passed ? 'SEO check passed' : 'SEO check failed';
    const details = [
      `Routes: ${report.routeCount}`,
      ...report.warnings.map((warning) => `Warning: ${warning}`),
      ...report.errors.map((error) => `Error: ${error}`),
    ];
    if (!report.passed) process.exitCode = 1;
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else printCompletion(title, details);
    return { title, details };
  }
  if (command === 'build') {
    const report = await runSeoBuild({
      ...(requestedConfigPath ? { config: requestedConfigPath } : {}),
      ...(options.output ? { output: options.output } : {}),
      ...(options.angular ? { angular: true } : {}),
      ...(options.strict ? { strict: true } : {}),
    });
    const title = report.passed ? 'SEO build completed' : 'SEO build failed';
    const details = [
      `Routes: ${report.routeCount}`,
      ...(report.generatedFiles.length > 0 ? [`Generated: ${report.generatedFiles.join(', ')}`] : []),
      ...report.warnings.map((warning) => `Warning: ${warning}`),
      ...report.errors.map((error) => `Error: ${error}`),
    ];
    if (!report.passed) process.exitCode = 1;
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else printCompletion(title, details);
    return { title, details };
  }
  if (command === 'analytics') {
    if (options.guiAnswers) {
      return runAnalyticsSetupFromAnswers(options, options.guiAnswers);
    }
    await runAnalyticsSetup(options);
    return;
  }
  if (command === 'metadata') {
    if (options.guiAnswers) {
      return runMetadataSetupFromAnswers(options, options.guiAnswers);
    }
    await runMetadataSetup(options);
    return;
  }
  if (command === 'status') {
    return angularStatus();
  }

  let configPath: string;
  let config: unknown;
  let configCreated = false;

  if (command === 'init') {
    configPath = requestedConfigPath ?? resolve(DEFAULT_CONFIG_FILE);
    if (await fileExists(configPath)) {
      throw new Error(`Config already exists at "${configPath}". Remove it before running init again.`);
    }
    if (!options.guiAnswers) assertInteractiveTerminal();
    config = options.guiAnswers
      ? await runSetupFromAnswers(configPath, options.output, options.guiAnswers)
      : await runSetupMenu(configPath, options.output);
    configCreated = true;
  } else {
    const existingConfigPath = requestedConfigPath
      ? await requireConfig(requestedConfigPath)
      : await findConfig(process.cwd());
    if (existingConfigPath) {
      configPath = existingConfigPath;
      config = await loadConfig(configPath);
    } else {
      if (!options.guiAnswers) assertInteractiveTerminal();
      configPath = requestedConfigPath ?? resolve(DEFAULT_CONFIG_FILE);
      console.log("No SEO config found. Let's create one.\n");
      config = options.guiAnswers
        ? await runSetupFromAnswers(configPath, options.output, options.guiAnswers)
        : await runSetupMenu(configPath, options.output);
      configCreated = true;
    }
  }

  validateConfig(config, configPath);
  const routes = config.sitemap.routes;
  if (routes.length === 0) {
    if (configCreated) {
      console.log('\nConfig was created without routes; add sitemap.routes before generating the sitemap.');
      return { title: 'SEO configuration created', details: ['Config: ' + configPath, 'Next step: Add sitemap.routes before generating files.'] };
    }
    throw new Error('No routes were configured. Add explicit URLs to sitemap.routes.');
  }

  const output = options.output ?? config.sitemap.output ?? 'public/sitemap.xml';
  const result = await writeSitemap({
      ...(config.metadata?.i18n ? { i18n: config.metadata.i18n } : {}),
    siteUrl: config.siteUrl,
    routes,
    ...(config.sitemap.exclude ? { exclude: config.sitemap.exclude } : {}),
    ...(config.sitemap.stylesheet !== undefined ? { stylesheet: config.sitemap.stylesheet } : {}),
    ...(config.sitemap.maxUrlsPerSitemap !== undefined
      ? { maxUrlsPerSitemap: config.sitemap.maxUrlsPerSitemap }
      : {}),
    output,
  });
  const generatedFiles = [`Sitemap: ${result.output} (${result.urlCount} URLs)`];
  for (const chunk of result.chunkOutputs ?? []) generatedFiles.push('Sitemap chunk: ' + chunk);
  if (result.stylesheetOutput) generatedFiles.push(`Stylesheet: ${result.stylesheetOutput}`);

  if (config.robots !== false) {
    const robots = config.robots ?? {};
    const robotsResult = await writeRobotsTxt({
      siteUrl: config.siteUrl,
      output: robots.output ?? join(dirname(output), 'robots.txt'),
      ...(robots.groups ? { groups: robots.groups } : {}),
      ...(robots.sitemap !== undefined
        ? { sitemap: robots.sitemap }
        : { sitemap: `/${basename(output)}` }),
    });
    generatedFiles.push(`Robots.txt: ${robotsResult.output}`);
  }
  return printCompletion('SEO files generated', generatedFiles);
}

function isSetupCancellation(error: unknown): boolean {
  return error instanceof SetupCancelledError ||
    (error instanceof Error && error.name === 'ExitPromptError');
}

main().catch((error: unknown) => {
  if (isSetupCancellation(error)) {
    console.log('\nSetup cancelled.');
    return;
  }
  console.error(`[error] ${formatError(error)}`);
  process.exitCode = 1;
});
