import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { access, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { runSeoCheck } from '../src/index.js';

async function createConfig(
  directory: string,
  body: unknown,
  filename = 'seo.config.cjs',
): Promise<string> {
  const path = join(directory, filename);
  await writeFile(path, `module.exports = ${JSON.stringify(body, null, 2)};\n`);
  return path;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

test('check validates a clean production config without writing any files', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ngx-seo-kit-check-clean-'));
  const config = await createConfig(directory, {
    siteUrl: 'https://example.com',
    metadata: {
      title: 'Example',
      description: 'Production Angular site',
      image: 'https://example.com/og.png',
      jsonLd: {
        '@type': 'SoftwareApplication',
        name: 'Example App',
        url: 'https://example.com/',
        offers: { price: 0, priceCurrency: 'USD' },
      },
    },
    sitemap: { routes: ['/', '/about'] },
  });

  const report = await runSeoCheck({ cwd: directory, config, strict: true });
  assert.equal(report.passed, true);
  assert.equal(report.routeCount, 2);
  assert.equal(report.errors.length, 0);
  assert.equal(report.warnings.length, 0);
  assert.equal(report.diagnostics.length, 0);
  assert.equal(await exists(join(directory, 'public', 'sitemap.xml')), false);
  assert.equal(await exists(join(directory, 'public', 'robots.txt')), false);
});

test('check fails with CONFIG_MISSING when no config file exists', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ngx-seo-kit-check-missing-'));
  const report = await runSeoCheck({ cwd: directory });

  assert.equal(report.passed, false);
  assert.equal(report.diagnostics[0]?.code, 'CONFIG_MISSING');
});

test('check reports JSON_LD_INVALID for invalid metadata.jsonLd in config', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ngx-seo-kit-check-jsonld-'));
  const config = await createConfig(directory, {
    siteUrl: 'https://example.com',
    metadata: {
      title: 'Example',
      jsonLd: {
        '@type': 'Product',
        name: 'Widget',
        offers: { price: 10, priceCurrency: 'tl' },
      },
    },
    sitemap: { routes: ['/'] },
  });

  const report = await runSeoCheck({ cwd: directory, config });
  assert.equal(report.passed, false);
  assert.equal(report.diagnostics[0]?.code, 'JSON_LD_INVALID');
  assert.match(report.errors[0] ?? '', /metadata\.jsonLd\.offers\.priceCurrency/);
});

test('check detects duplicate routes and empty routes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ngx-seo-kit-check-routes-'));
  const dupConfig = await createConfig(
    directory,
    {
      siteUrl: 'https://example.com',
      sitemap: { routes: ['/', '//'] },
    },
    'dup.config.cjs',
  );
  const dupReport = await runSeoCheck({ cwd: directory, config: dupConfig });
  assert.equal(dupReport.passed, false);
  assert.ok(dupReport.diagnostics.some((d) => d.code === 'DUPLICATE_ROUTES'));

  const emptyConfig = await createConfig(
    directory,
    {
      siteUrl: 'https://example.com',
      sitemap: { routes: [] },
    },
    'empty.config.cjs',
  );
  const emptyReport = await runSeoCheck({ cwd: directory, config: emptyConfig });
  assert.equal(emptyReport.passed, false);
  assert.ok(emptyReport.diagnostics.some((d) => d.code === 'ROUTES_EMPTY'));
});

test('check emits actionable production warnings and promotes them in strict mode', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ngx-seo-kit-check-warnings-'));
  const config = await createConfig(directory, {
    siteUrl: 'http://localhost:4200',
    metadata: { title: 'Dev App' },
    sitemap: {
      routes: ['/'],
      exclude: ['/'],
      output: 'public/sitemap.json',
    },
    robots: {
      groups: [{ userAgent: '*', disallow: ['/'] }],
    },
  });

  const normal = await runSeoCheck({ cwd: directory, config });
  assert.equal(normal.passed, true);
  const codes = new Set(normal.diagnostics.map((d) => d.code));
  assert.ok(codes.has('SITE_URL_NOT_HTTPS'));
  assert.ok(codes.has('SITE_URL_LOCALHOST'));
  assert.ok(codes.has('INVALID_OUTPUT_PATH'));
  assert.ok(codes.has('ROUTES_ALL_EXCLUDED'));
  assert.ok(codes.has('ROBOTS_DISALLOW_ALL'));
  assert.ok(codes.has('METADATA_DESCRIPTION_MISSING'));
  assert.ok(codes.has('METADATA_IMAGE_MISSING'));

  const strict = await runSeoCheck({ cwd: directory, config, strict: true });
  assert.equal(strict.passed, false);
  assert.ok(strict.errors.every((e) => e.startsWith('Strict mode:')));
});

test('CLI check exits 0 on valid config and 1 on strict failure with JSON report', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ngx-seo-kit-check-cli-'));
  await createConfig(directory, {
    siteUrl: 'https://example.com',
    metadata: { title: 'Example' },
    sitemap: { routes: ['/'] },
  });
  const cli = resolve('dist/src/cli.js');
  const env = { ...process.env, NGX_SEO_KIT_DISABLE_UPDATE_CHECK: '1' };

  const ok = spawnSync(process.execPath, [cli, 'check', '--json'], {
    cwd: directory,
    encoding: 'utf8',
    env,
  });
  assert.equal(ok.status, 0, ok.stderr);
  const okReport = JSON.parse(ok.stdout);
  assert.equal(okReport.passed, true);
  assert.equal(await exists(join(directory, 'public', 'sitemap.xml')), false);

  const strictFail = spawnSync(process.execPath, [cli, 'check', '--strict', '--json'], {
    cwd: directory,
    encoding: 'utf8',
    env,
  });
  assert.equal(strictFail.status, 1);
  const strictReport = JSON.parse(strictFail.stdout);
  assert.equal(strictReport.passed, false);
  assert.ok(strictReport.diagnostics.some((d: { code: string }) => d.code === 'METADATA_DESCRIPTION_MISSING'));
});
