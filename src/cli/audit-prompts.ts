import { findConfig, loadConfig } from './config.js';
import confirm from '@inquirer/confirm';
import input from '@inquirer/input';
import select from '@inquirer/select';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import process from 'node:process';
import type { AuditOptions } from '../audit/types.js';
import { isInteractiveTerminal } from './terminal.js';

export async function liveAuditDefault(configPath?: string): Promise<string | undefined> {
  try {
    const path = configPath ?? await findConfig(process.cwd());
    if (!path) return undefined;
    const config = await loadConfig(path) as { siteUrl?: unknown };
    if (typeof config?.siteUrl !== 'string') return undefined;
    const url = config.siteUrl.trim();
    if (['https:', 'http:'].includes(new URL(url).protocol)) return url;
  } catch {
    // A missing or unreadable config should still allow manual URL entry.
  }
  return undefined;
}

export async function promptInteractiveAuditOptions(configPath?: string): Promise<AuditOptions> {
  const mode = await select<'build' | 'live'>({
    message: 'Which audit mode would you like to run?',
    choices: [
      {
        name: 'Build-Time (local docs/ or dist/)',
        value: 'build',
        description: 'Fast offline scan of prerendered HTML, images, JS gzip budget, sitemap & robots.',
      },
      {
        name: 'Live URL (https://...)',
        value: 'live',
        description: 'Live HTTP headers, HTTPS redirect, TLS, AI crawlers, and optional Lighthouse/PSI.',
      },
    ],
  });

  if (mode === 'build') {
    const dir = (
      await input({
        message: 'Build directory to scan (leave blank to auto-detect docs/ or dist/):',
        default: '',
      })
    ).trim();

    const drift = await select<'none' | 'baseline' | 'compare'>({
      message: 'SEO Drift snapshot?',
      choices: [
        { name: 'None', value: 'none' },
        { name: 'Save baseline (.ngx-seo-baseline.json)', value: 'baseline' },
        { name: 'Compare against saved baseline', value: 'compare' },
      ],
    });

    return {
      ...(dir ? { dir } : {}),
      ...(drift === 'baseline' ? { baseline: true } : {}),
      ...(drift === 'compare' ? { compare: true } : {}),
    };
  }

  const siteUrl = await liveAuditDefault(configPath);
  const url = (
    await input({
      message: siteUrl ? 'Live URL to audit:' : 'Live URL to audit (e.g. https://example.com):',
      ...(siteUrl ? { default: siteUrl } : {}),
      validate: (value) => {
        try {
          const parsed = new URL(value.trim());
          return parsed.protocol === 'https:' || parsed.protocol === 'http:'
            ? true
            : 'Enter a valid http:// or https:// URL.';
        } catch {
          return 'Enter a valid http:// or https:// URL.';
        }
      },
    })
  ).trim();

  const perfTool = await select<'none' | 'lighthouse' | 'unlighthouse' | 'psi'>({
    message: 'Include external Lab/Field performance check?',
    choices: [
      {
        name: 'None (fast, zero downloads, no API key)',
        value: 'none',
      },
      {
        name: 'Local Lighthouse (uses local Chrome; downloads via npx if needed)',
        value: 'lighthouse',
      },
      {
        name: 'Local Unlighthouse (multi-page scan; downloads via npx if needed)',
        value: 'unlighthouse',
      },
      {
        name: 'Google PageSpeed Insights + CrUX Field Data (free API key recommended)',
        value: 'psi',
      },
    ],
  });

  const options: AuditOptions = {
    url,
    ...(perfTool === 'lighthouse' ? { lighthouse: true } : {}),
    ...(perfTool === 'unlighthouse' ? { unlighthouse: true } : {}),
    ...(perfTool === 'psi' ? { psi: true } : {}),
  };

  return confirmExternalAuditRequirements(options);
}

export async function confirmExternalAuditRequirements(
  options: AuditOptions,
  nonInteractive = false,
): Promise<AuditOptions> {
  if (nonInteractive || !isInteractiveTerminal()) {
    return options;
  }

  const next: AuditOptions = { ...options };

  if (next.lighthouse && !isPackageInstalled('lighthouse')) {
    const ok = await confirm({
      message:
        'Lighthouse is not installed locally. Download and run it via npx now? (Requires local Chrome/Chromium)',
      default: true,
    });
    if (!ok) {
      delete next.lighthouse;
    }
  }

  if (next.unlighthouse && !isPackageInstalled('@unlighthouse/cli')) {
    const ok = await confirm({
      message:
        '@unlighthouse/cli is not installed locally. Download and run it via npx now? (Requires local Chrome/Chromium)',
      default: true,
    });
    if (!ok) {
      delete next.unlighthouse;
    }
  }

  if (next.psi && !next.psiKey && !process.env.PAGESPEED_API_KEY) {
    const key = (
      await input({
        message:
          'Google PageSpeed Insights API key (optional — press Enter to try without a key, or get a free key at developers.google.com/speed/docs/insights/v5/get-started):',
        default: '',
      })
    ).trim();
    if (key) {
      next.psiKey = key;
    }
  }

  return next;
}

function isPackageInstalled(packageName: string): boolean {
  try {
    const req = createRequire(resolve(process.cwd(), 'package.json'));
    req.resolve(packageName);
    return true;
  } catch {
    return false;
  }
}
