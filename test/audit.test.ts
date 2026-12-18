import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import {
  analyzeRobotsTxt,
  buildIndexNowPayload,
  formatAuditReport,
  parseImageDimensions,
  parsePsiPayload,
  runSeoAudit,
  submitIndexNow,
} from '../src/index.js';

const execFileAsync = promisify(execFile);

function makeFakePng(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  buf[0] = 0x89;
  buf.write('PNG\r\n\x1a\n', 1, 'ascii');
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

test('parseImageDimensions reads PNG dimensions without external dependencies', () => {
  const info = parseImageDimensions(makeFakePng(1200, 630), '.png');
  assert.deepEqual(info, { width: 1200, height: 630, format: 'png' });
});

test('analyzeRobotsTxt separates AI search citability bots from AI training bots', () => {
  const analysis = analyzeRobotsTxt(`
User-agent: GPTBot
Disallow: /

User-agent: Google-Extended
Disallow: /

User-agent: *
Allow: /

Sitemap: https://example.com/sitemap.xml
`);
  assert.equal(analysis.present, true);
  assert.equal(analysis.blocksAll, false);
  assert.deepEqual(analysis.sitemaps, ['https://example.com/sitemap.xml']);
  assert.ok(analysis.searchBots.every((b) => b.allowed));
  assert.equal(analysis.trainingBots.find((b) => b.bot === 'GPTBot')?.allowed, false);
  assert.equal(analysis.trainingBots.find((b) => b.bot === 'Google-Extended')?.allowed, false);
});

test('runSeoAudit scores a clean prerendered build directory as Grade A', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ngx-seo-audit-clean-'));
  try {
    await mkdir(join(dir, 'media'), { recursive: true });
    await writeFile(join(dir, 'media', 'hero.png'), makeFakePng(600, 400));
    await writeFile(join(dir, '404.html'), '<h1>Not found</h1>');
    await writeFile(
      join(dir, 'robots.txt'),
      'User-agent: *\nAllow: /\n\nSitemap: https://example.com/sitemap.xml\n',
    );
    await writeFile(
      join(dir, 'sitemap.xml'),
      '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://example.com/</loc></url></urlset>',
    );
    const words = 'MiBudsClient manages Xiaomi and Redmi earbuds on Windows and Linux with battery monitoring and EQ presets. '.repeat(8);
    await writeFile(
      join(dir, 'index.html'),
      `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>MiBudsClient – Desktop control for Xiaomi earbuds</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="Monitor battery levels, noise control, EQ presets, and touch gestures for Xiaomi and Redmi earbuds on Windows and Linux.">
  <link rel="canonical" href="https://example.com/">
  <link rel="icon" href="media/hero.png">
  <meta property="og:title" content="MiBudsClient">
  <meta property="og:description" content="Desktop client for Xiaomi earbuds.">
  <meta property="og:url" content="https://example.com/">
  <meta property="og:type" content="website">
  <meta property="og:locale" content="en_US">
  <meta property="og:image" content="https://example.com/media/hero.png">
  <meta name="twitter:card" content="summary_large_image">
  <script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'MiBudsClient',
    url: 'https://example.com/',
    author: { '@type': 'Person', name: 'Cesur Polat' },
    sameAs: ['https://github.com/CesurPolat/MiBudsClient'],
  })}</script>
</head>
<body>
  <main>
    <h1>MiBudsClient</h1>
    <p>${words}</p>
    <img src="media/hero.png" width="600" height="400" fetchpriority="high" alt="MiBudsClient desktop preview">
    <ul><li>Battery monitoring</li><li>ANC</li></ul>
  </main>
</body>
</html>`,
    );

    const report = await runSeoAudit({ dir });
    assert.equal(report.mode, 'build');
    assert.equal(report.passed, true);
    assert.ok(report.score >= 90, `Expected score >= 90, got ${report.score}`);
    assert.equal(report.grade, 'A');
    assert.equal(report.categories.find((c) => c.id === 'security')?.status, 'not_measured');
    assert.match(formatAuditReport(report), /SEO Audit PASSED/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('runSeoAudit catches CSR shell, relative og:image, oversized image dimensions, and blocked assets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ngx-seo-audit-broken-'));
  try {
    await mkdir(join(dir, 'media'), { recursive: true });
    await writeFile(join(dir, 'media', 'huge.png'), makeFakePng(2000, 1000));
    await writeFile(
      join(dir, 'robots.txt'),
      'User-agent: *\nDisallow: /assets/\n\nUser-agent: OAI-SearchBot\nDisallow: /\n',
    );
    await writeFile(
      join(dir, 'index.html'),
      `<!doctype html>
<html>
<head>
  <meta property="og:image" content="media/huge.png">
</head>
<body>
  <app-root></app-root>
  <img src="media/huge.png" width="300" height="300" loading="lazy">
</body>
</html>`,
    );

    const report = await runSeoAudit({ dir });
    const codes = new Set(report.findings.map((f) => f.code));
    assert.equal(report.passed, false);
    assert.ok(codes.has('ROBOTS_BLOCKS_RENDER_ASSETS'));
    assert.ok(codes.has('AI_SEARCH_BOTS_BLOCKED'));
    assert.ok(codes.has('SITEMAP_MISSING'));
    assert.ok(codes.has('CANONICAL_MISSING'));
    assert.ok(codes.has('OG_IMAGE_RELATIVE'));
    assert.ok(codes.has('CSR_EMPTY_SHELL'));
    assert.ok(codes.has('IMG_OVERSIZED_DIMENSIONS'));
    assert.ok(codes.has('IMG_ASPECT_RATIO_MISMATCH'));
    assert.ok(codes.has('LCP_IMG_LAZY_LOADED'));
    assert.ok(codes.has('IMG_MISSING_ALT'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('CLI audit command prints JSON report and honors --min-score exit code', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ngx-seo-audit-cli-'));
  try {
    await writeFile(join(dir, 'index.html'), '<html><body><app-root></app-root></body></html>');
    const cliPath = new URL('../src/cli.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

    let exitCode = 0;
    let stdout = '';
    try {
      const res = await execFileAsync(process.execPath, [
        cliPath,
        'audit',
        '--dir',
        dir,
        '--json',
        '--min-score',
        '80',
      ]);
      stdout = res.stdout;
    } catch (error) {
      const execErr = error as { code?: number; stdout?: string };
      exitCode = execErr.code ?? 1;
      stdout = execErr.stdout ?? '';
    }

    assert.equal(exitCode, 1);
    const parsed = JSON.parse(stdout) as { passed: boolean; score: number };
    assert.equal(parsed.passed, false);
    assert.ok(parsed.score < 80);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('deep F2 checks catch watermarks, generic filenames, duplicate images, layout animations, and Consent Mode v2', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ngx-seo-audit-deep-'));
  try {
    const identicalPng = makeFakePng(800, 600);
    await mkdir(join(dir, 'media'), { recursive: true });
    await writeFile(join(dir, 'media', 'IMG_0042.png'), identicalPng);
    await writeFile(join(dir, 'media', 'copy.png'), identicalPng);
    await writeFile(
      join(dir, 'styles.css'),
      '@font-face { font-family: Test; src: url(a.woff2); } @keyframes slide { from { top: 0; } to { top: 20px; } }',
    );
    await writeFile(
      join(dir, 'index.html'),
      `<!doctype html>
<html lang="en">
<head>
  <title>Completely Different Page Name</title>
  <link rel="stylesheet" href="styles.css">
  <script async src="https://www.googletagmanager.com/gtag/js?id=G-12345678"></script>
</head>
<body>
  <main>
    <h1>MiBudsClient Earbuds</h1>
    <p>Hello\u200Bworld! <a href="/more">click here</a></p>
    <div onclick="go()">Tap</div>
    <img src="media/IMG_0042.png" width="800" height="600" alt="photo">
    <img src="media/copy.png" width="800" height="600" alt="copy">
  </main>
</body>
</html>`,
    );

    const report = await runSeoAudit({ dir });
    const codes = new Set(report.findings.map((f) => f.code));
    assert.ok(codes.has('NON_SEMANTIC_INTERACTIVE_ELEMENTS'));
    assert.ok(codes.has('IMG_GENERIC_FILENAME'));
    assert.ok(codes.has('ANCHOR_TEXT_GENERIC'));
    assert.ok(codes.has('INVISIBLE_UNICODE_WATERMARKS'));
    assert.ok(codes.has('DUPLICATE_IMAGES_IN_BUILD'));
    assert.ok(codes.has('FONT_DISPLAY_SWAP_MISSING'));
    assert.ok(codes.has('CSS_LAYOUT_ANIMATION_CLS'));
    assert.ok(codes.has('ANALYTICS_STACK_STATUS'));
    assert.ok(codes.has('CONSENT_MODE_V2_MISSING_WITH_GA4'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('SEO Drift baseline and compare detect canonical and title regressions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ngx-seo-audit-drift-'));
  try {
    const htmlPath = join(dir, 'index.html');
    await writeFile(
      htmlPath,
      '<!doctype html><html lang="en"><head><title>Original Title</title><link rel="canonical" href="https://example.com/"></head><body><main><h1>Original Title</h1></main></body></html>',
    );

    const first = await runSeoAudit({ cwd: dir, dir, baseline: true });
    assert.ok(first.baselineSavedPath);

    await writeFile(
      htmlPath,
      '<!doctype html><html lang="en"><head><title>Changed Title</title><link rel="canonical" href="https://example.com/other"></head><body><main><h1>Changed Title</h1></main></body></html>',
    );

    const second = await runSeoAudit({ cwd: dir, dir, compare: true });
    assert.ok(second.drift);
    assert.ok(second.drift.regressions >= 2);
    assert.ok(second.drift.items.some((i) => i.field === 'canonical' && i.severity === 'critical'));
    assert.ok(second.drift.items.some((i) => i.field === 'title'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('parsePsiPayload extracts CrUX field CWV and Lighthouse lab scores', () => {
  const result = parsePsiPayload({
    lighthouseResult: {
      categories: {
        performance: { score: 0.92 },
        accessibility: { score: 0.98 },
        'best-practices': { score: 1 },
        seo: { score: 0.95 },
      },
      audits: {
        'largest-contentful-paint': { numericValue: 1850 },
        'cumulative-layout-shift': { numericValue: 0.02 },
        'total-blocking-time': { numericValue: 45 },
        'unused-javascript': {
          title: 'Reduce unused JavaScript',
          score: 0.45,
          scoreDisplayMode: 'numeric',
          displayValue: 'Potential savings of 48 KiB',
        },
      },
    },
    loadingExperience: {
      overall_category: 'AVERAGE',
      metrics: {
        LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2900 },
        INTERACTION_TO_NEXT_PAINT: { percentile: 240 },
        CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 5 },
      },
    },
  });

  assert.equal(result.lab?.performanceScore, 92);
  assert.equal(result.lab?.diagnostics?.[0]?.id, 'unused-javascript');
  assert.equal(result.field?.lcpMs, 2900);
  assert.equal(result.field?.inpMs, 240);
  assert.equal(result.field?.cls, 0.05);
  assert.ok(result.findings.some((f) => f.code === 'CWV_FIELD_LCP_POOR'));
  assert.ok(result.findings.some((f) => f.code === 'CWV_FIELD_INP_POOR'));
});

test('IndexNow builds valid payload and supports dry-run submission', async () => {
  const payload = buildIndexNowPayload({
    host: 'mibuds.cesurpolat.dev',
    key: 'a1b2c3d4e5f6',
    urls: ['https://mibuds.cesurpolat.dev/'],
  });
  assert.equal(payload.keyLocation, 'https://mibuds.cesurpolat.dev/a1b2c3d4e5f6.txt');

  const dry = await submitIndexNow({
    host: 'mibuds.cesurpolat.dev',
    key: 'a1b2c3d4e5f6',
    urls: ['https://mibuds.cesurpolat.dev/'],
    dryRun: true,
  });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.accepted, true);
});
