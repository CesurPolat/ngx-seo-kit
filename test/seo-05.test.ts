import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  generateSitemapIndex,
  installAngularBuildHook,
  runAngularSeoBuilder,
  writeSitemap,
} from '../src/index.js';

test('generateSitemapIndex outputs valid <sitemapindex> XML', () => {
  const xml = generateSitemapIndex({
    sitemaps: [
      { loc: 'https://example.com/sitemap-1.xml', lastmod: '2026-12-18' },
      'https://example.com/sitemap-2.xml',
    ],
  });
  assert.match(xml, /<sitemapindex xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.match(xml, /<loc>https:\/\/example\.com\/sitemap-1\.xml<\/loc>/);
  assert.match(xml, /<lastmod>2026-12-18<\/lastmod>/);
  assert.match(xml, /<loc>https:\/\/example\.com\/sitemap-2\.xml<\/loc>/);
});

test('writeSitemap splits routes into chunked sitemaps and writes a sitemap index when exceeding maxUrlsPerSitemap', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ngx-seo-sitemap-index-'));
  try {
    const routes = Array.from({ length: 5 }, (_, i) => `/page-${i + 1}`);
    const result = await writeSitemap({
      siteUrl: 'https://example.com',
      routes,
      output: join(dir, 'sitemap.xml'),
      maxUrlsPerSitemap: 2,
    });

    assert.equal(result.urlCount, 5);
    assert.equal(result.chunkOutputs?.length, 3);

    const indexXml = await readFile(join(dir, 'sitemap.xml'), 'utf8');
    assert.match(indexXml, /<sitemapindex\b/);
    assert.match(indexXml, /https:\/\/example\.com\/sitemap-1\.xml/);
    assert.match(indexXml, /https:\/\/example\.com\/sitemap-3\.xml/);

    const chunk1 = await readFile(join(dir, 'sitemap-1.xml'), 'utf8');
    assert.equal((chunk1.match(/<url>/g) ?? []).length, 2);
    const chunk3 = await readFile(join(dir, 'sitemap-3.xml'), 'utf8');
    assert.equal((chunk3.match(/<url>/g) ?? []).length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('runAngularSeoBuilder generates SEO files and schedules the Angular build target', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ngx-seo-builder-'));
  try {
    await writeFile(
      join(dir, 'seo.config.mjs'),
      `export default {
  siteUrl: 'https://example.com',
  sitemap: { output: 'public/sitemap.xml', routes: ['/'] },
  robots: { output: 'public/robots.txt' },
};`,
    );

    const scheduled: Array<{ project: string; target: string; configuration?: string }> = [];
    const output = await runAngularSeoBuilder(
      { buildTarget: 'demo-app:build:production' },
      {
        workspaceRoot: dir,
        logger: { info() {}, warn() {}, error() {} },
        async scheduleTarget(target) {
          scheduled.push(target);
          return { result: Promise.resolve({ success: true }) };
        },
      },
    );

    assert.equal(output.success, true);
    assert.deepEqual(scheduled, [
      { project: 'demo-app', target: 'build', configuration: 'production' },
    ]);
    const sitemap = await readFile(join(dir, 'public', 'sitemap.xml'), 'utf8');
    assert.match(sitemap, /https:\/\/example\.com\//);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('installAngularBuildHook adds opt-in seo-build target without overwriting build', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ngx-seo-hook-'));
  try {
    await writeFile(
      join(dir, 'angular.json'),
      JSON.stringify(
        {
          version: 1,
          projects: {
            'my-app': {
              architect: {
                build: { builder: '@angular/build:application' },
              },
            },
          },
        },
        null,
        2,
      ),
    );

    const result = await installAngularBuildHook({ cwd: dir, strict: true });
    assert.equal(result.project, 'my-app');
    assert.equal(result.targetName, 'seo-build');
    assert.equal(result.action, 'added');

    const updated = JSON.parse(await readFile(join(dir, 'angular.json'), 'utf8')) as {
      projects: {
        'my-app': {
          architect: {
            build: { builder: string };
            'seo-build': { builder: string; options: { buildTarget: string; strict: boolean } };
          };
        };
      };
    };
    assert.equal(updated.projects['my-app'].architect.build.builder, '@angular/build:application');
    assert.equal(updated.projects['my-app'].architect['seo-build'].builder, 'ngx-seo-kit:build');
    assert.equal(
      updated.projects['my-app'].architect['seo-build'].options.buildTarget,
      'my-app:build:production',
    );
    assert.equal(updated.projects['my-app'].architect['seo-build'].options.strict, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
