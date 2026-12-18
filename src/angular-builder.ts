import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runSeoBuild } from './seo-build.js';

export interface AngularSeoBuilderOptions {
  buildTarget?: string;
  config?: string;
  output?: string;
  strict?: boolean;
}

export interface AngularBuilderLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface AngularBuilderRun {
  result: Promise<{ success: boolean; error?: string }>;
}

export interface AngularBuilderContext {
  workspaceRoot: string;
  logger: AngularBuilderLogger;
  scheduleTarget?(target: {
    project: string;
    target: string;
    configuration?: string;
  }): Promise<AngularBuilderRun>;
}

export interface AngularBuilderOutput {
  success: boolean;
  error?: string;
}

export async function runAngularSeoBuilder(
  options: AngularSeoBuilderOptions,
  context: AngularBuilderContext,
): Promise<AngularBuilderOutput> {
  context.logger.info('[ngx-seo-kit] Running build-time SEO generation and validation...');
  const report = await runSeoBuild({
    cwd: context.workspaceRoot,
    ...(options.config ? { config: options.config } : {}),
    ...(options.output ? { output: options.output } : {}),
    ...(options.strict ? { strict: true } : {}),
  });

  for (const file of report.generatedFiles) {
    context.logger.info(`[ngx-seo-kit] ${file}`);
  }
  for (const warning of report.warnings) {
    context.logger.warn(`[ngx-seo-kit] ${warning}`);
  }

  if (!report.passed) {
    const errorMessage = report.errors.join(' | ') || 'SEO build validation failed.';
    context.logger.error(`[ngx-seo-kit] ${errorMessage}`);
    return { success: false, error: errorMessage };
  }

  if (!options.buildTarget) {
    return { success: true };
  }

  if (!context.scheduleTarget) {
    return {
      success: false,
      error: 'Angular Architect context.scheduleTarget is unavailable.',
    };
  }

  const parsedTarget = parseTargetString(options.buildTarget);
  context.logger.info(`[ngx-seo-kit] Scheduling Angular target "${options.buildTarget}"...`);
  const run = await context.scheduleTarget(parsedTarget);
  return run.result;
}

export interface InstallBuildHookOptions {
  cwd?: string;
  project?: string;
  targetName?: string;
  strict?: boolean;
}

export interface InstallBuildHookResult {
  angularJsonPath: string;
  project: string;
  targetName: string;
  buildTarget: string;
  action: 'added' | 'updated';
}

export async function installAngularBuildHook(
  options: InstallBuildHookOptions = {},
): Promise<InstallBuildHookResult> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const angularJsonPath = resolve(cwd, 'angular.json');
  const raw = await readFile(angularJsonPath, 'utf8').catch(() => {
    throw new Error(`angular.json not found at "${angularJsonPath}".`);
  });

  const workspace = JSON.parse(raw) as {
    defaultProject?: string;
    projects?: Record<string, { architect?: Record<string, unknown> }>;
  };

  const projectNames = Object.keys(workspace.projects ?? {});
  const project = options.project ?? workspace.defaultProject ?? projectNames[0];
  if (!project || !workspace.projects?.[project]) {
    throw new Error('Could not find an Angular project inside angular.json.');
  }

  const targetName = options.targetName ?? 'seo-build';
  const buildTarget = `${project}:build:production`;
  const architect = (workspace.projects[project]!.architect ??= {});
  const existed = targetName in architect;

  architect[targetName] = {
    builder: 'ngx-seo-kit:build',
    options: {
      buildTarget,
      ...(options.strict ? { strict: true } : {}),
    },
  };

  await writeFile(angularJsonPath, `${JSON.stringify(workspace, null, 2)}\n`, 'utf8');
  return {
    angularJsonPath,
    project,
    targetName,
    buildTarget,
    action: existed ? 'updated' : 'added',
  };
}

function parseTargetString(target: string): {
  project: string;
  target: string;
  configuration?: string;
} {
  const parts = target.split(':');
  if (parts.length < 2 || !parts[0] || !parts[1]) {
    throw new Error(
      `Invalid buildTarget "${target}". Expected "<project>:<target>" or "<project>:<target>:<configuration>".`,
    );
  }
  return {
    project: parts[0],
    target: parts[1],
    ...(parts[2] ? { configuration: parts[2] } : {}),
  };
}

const builder = {
  [Symbol.for('@angular-devkit/architect:builder')]: true,
  handler: (options: AngularSeoBuilderOptions, context: AngularBuilderContext) =>
    runAngularSeoBuilder(options, context),
};

export default builder;
