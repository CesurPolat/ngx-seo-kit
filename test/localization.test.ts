import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createLocalBusinessJsonLd, generateSitemap, runSeoCheck } from '../src/index.js';
import { catalogs, editCatalogs } from '../src/cli/i18n.js';
import { SeoMetadataRuntime } from '../src/metadata/runtime.js';
import { applyTranslations, missingItems } from '../src/cli/translation.js';
import { presetLocales } from '../src/cli/language-settings.js';
import { listTranslationModels, translateText, type TranslationConnection } from '../src/cli/translation-api.js';
import { readFile } from 'node:fs/promises';
import { validateLocales } from '../src/cli/language-settings.js';
import { callMcpTool } from '../src/mcp/tools.js';
const siteUrl = 'https://example.com';
const routes = ['/en','/tr'];
const i18n = { locales: ['en','tr'], defaultLocale:'en', pages:{ home:{en:'/en',tr:'/tr'} } };

test('reciprocal sitemap and SSR tags share page mappings', () => {
  const xml = generateSitemap({siteUrl,routes,i18n});
  assert.equal(xml.match(/<xhtml:link/g)?.length,6);
  assert.equal(xml.match(/hreflang="x-default" href="https:\/\/example.com\/en"/g)?.length,2);
  assert.throws(() => generateSitemap({siteUrl,routes,i18n:{...i18n,locales:['en','tr_TR']}}));
  const tags: Record<string,string>[] = [];
  const runtime = new SeoMetadataRuntime({
    title:{setTitle(){}}, meta:{updateTag(){},removeTag(){}},
    document:{querySelector:()=>null,head:{appendChild(){}},createElement(){
      const tag: Record<string,string> = {};
      tags.push(tag);
      return {setAttribute(k,v){tag[k]=v;}};
    }}
  }, {title:'Fallback',i18n:{...i18n,catalogs:{tr:{'seo.home.title':'Merhaba'}}}},siteUrl);
  const result = runtime.update([], '/tr');
  assert.equal(result.title,'Merhaba');
  assert.equal(result.locale,'tr');
  assert.equal(tags.find(t=>t.hreflang==='en')?.href,siteUrl+'/en');
});

test('extract, edit, save, re-extract and check missing routes',async t=>{
  const cwd = await mkdtemp(join(tmpdir(),'languages-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  await mkdir(join(cwd,'src'));
  await writeFile(join(cwd,'src','app.html'),"{{ 'hello' | translate }} {{ 'bye' | transloco }} <p i18n='@@name'>Name</p>");
  const config = {siteUrl,sitemap:{routes},metadata:{title:'Home',i18n}};
  const save = (file='seo.config.cjs') => writeFile(join(cwd,file),'module.exports='+JSON.stringify(config));
  await save();
  for (const [provider, expected] of [['ngx-translate','hello'],['transloco','bye'],['angular-localize','name']] as const) {
    const scoped = await catalogs(cwd,{...i18n,provider});
    assert.deepEqual([...scoped.keys],['seo.home.title','seo.home.description',expected]);
  }
  assert.deepEqual([...(await catalogs(cwd,i18n)).keys],['seo.home.title','seo.home.description']);
  const dependencies = {'@ngx-translate/core':'1'};
  await writeFile(join(cwd,'package.json'),JSON.stringify({dependencies}));
  assert.deepEqual([...(await catalogs(cwd,i18n)).keys],['seo.home.title','seo.home.description','hello']);
  assert.equal((await catalogs(cwd,{...i18n,provider:'none'})).keys.size,2);
  await writeFile(join(cwd,'package.json'),JSON.stringify({dependencies,devDependencies:{'@angular/localize':'1','@jsverse/transloco':'1'}}));
  const model = await catalogs(cwd,i18n);
  assert.equal(model.missing.length,9);
  assert.equal(model.files.get('en')?.name,'Name');
  assert.ok((await runSeoCheck({cwd})).errors.some(e=>e.includes('tr: hello')));
  const url = await new Promise<string>(resolve=>void editCatalogs(model,resolve));
  const html = await (await fetch(url)).text();
  assert.match(html,/<th>en<th>tr/);
  const body = new URLSearchParams();
  for(let i=1;i<=10;i++) body.set(String(i),'value'+i);
  const response = await fetch(url,{method:'POST',body,headers:{origin:new URL(url).origin}});
  assert.equal(response.status,200);
  const again = await catalogs(cwd,i18n);
  await again.save();
  assert.equal(again.files.get('tr')?.['seo.home.title'],'value2');
  assert.deepEqual((await runSeoCheck({cwd})).errors,[]);
  const single = await catalogs(cwd,i18n,'tr');
  assert.deepEqual([...single.files.keys()],['tr']);
  single.files.get('tr')!['seo.home.title'] = 'Merhaba';
  await single.save();
  const saved = await catalogs(cwd,i18n);
  assert.equal(saved.files.get('en')?.['seo.home.title'],'value1');
  assert.equal(saved.files.get('tr')?.['seo.home.title'],'Merhaba');
  config.sitemap.routes=['/tr'];
  await save('bad.cjs');
  assert.match((await runSeoCheck({cwd,config:'bad.cjs'})).errors.join(),/hreflang/);
});

test('check rejects inconsistent NAP for a location and allows multiple branches',async t=>{
  const cwd = await mkdtemp(join(tmpdir(),'locations-'));
  t.after(()=>rm(cwd,{recursive:true,force:true}));
  const item = createLocalBusinessJsonLd({name:'Shop',telephone:'+90 555 1234567',
    address:{'@type':'PostalAddress',streetAddress:'Main',addressLocality:'Izmir',postalCode:'35000',addressCountry:'TR'},
    openingHours:'Mo-Fr 09:00-17:00',areaServed:['Izmir']});
  assert.throws(()=>createLocalBusinessJsonLd({...item,geo:{'@type':'GeoCoordinates',latitude:91,longitude:1}}));
  for(const streetAddress of ['Other','Main']){
    const jsonLd=[item,{...item,address:{...item.address,streetAddress},telephone:'5559999999'}];
    await writeFile(join(cwd,streetAddress+'.cjs'),'module.exports='+JSON.stringify({siteUrl,sitemap:{routes},metadata:{title:'Shop',jsonLd}}));
    assert.equal((await runSeoCheck({cwd,config:streetAddress+'.cjs'})).errors.some(e=>e.includes('NAP')),streetAddress==='Main');
  }
});


test('translation job includes only blank targets and can be read through MCP', async t => {
  const root = await mkdtemp(join(tmpdir(),'translate-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  assert.throws(()=>validateLocales(['en','en']));
  assert.throws(()=>validateLocales(['../bad']));
  const model = await catalogs(root,i18n);
  const en = model.files.get('en')!;
  en['seo.home.title']='Home';
  en['seo.home.description']='Description';
  model.files.get('tr')!['seo.home.description']='Existing';
  const items = missingItems(model,'en');
  assert.deepEqual(items,[{key:'seo.home.title',text:'Home',target:'tr'}]);
  await mkdir(join(root,'.ngx-seo-kit'));
  await writeFile(join(root,'.ngx-seo-kit/translation-job.json'),JSON.stringify({source:'en',items}));
  const response = await callMcpTool('get_translation_job',{},root);
  assert.deepEqual(response.structuredContent,{source:'en',items});
  const jobFile = join(root, '.ngx-seo-kit/translation-job.json');
  await writeFile(jobFile, JSON.stringify({ source: 'en', items, directory: 'public/i18n' }));
  assert.equal((await callMcpTool('get_translation_job', {}, root)).structuredContent?.directory, 'public/i18n');
  await writeFile(jobFile, JSON.stringify({ source: 'en', items, directory: '../outside' }));
  assert.equal((await callMcpTool('get_translation_job', {}, root)).isError, true);
});

test('model discovery lists text models and follows Gemini pages', async () => {
  const openAI = await listTranslationModels('OpenAI API', 'fixture', async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/models');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture');
    return Response.json({ data: [{ id: 'gpt-5-mini' }, { id: 'gpt-realtime' }, { id: 'text-embedding-3-small' }] });
  });
  assert.deepEqual(openAI, ['gpt-5-mini']);

  const openRouter = await listTranslationModels('OpenRouter', 'fixture', async url => {
    assert.equal(url, 'https://openrouter.ai/api/v1/models/user');
    return Response.json({ data: [
      { id: 'test/text', architecture: { input_modalities: ['text'], output_modalities: ['text'] } },
      { id: 'test/image', architecture: { input_modalities: ['text'], output_modalities: ['image'] } },
    ] });
  });
  assert.deepEqual(openRouter, ['test/text']);

  const gemini = await listTranslationModels('Gemini API', 'fixture', async (url, init) => {
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'fixture');
    const page = new URL(String(url)).searchParams.get('pageToken');
    if (!page) return Response.json({
      models: [{ name: 'models/gemini-a', supportedGenerationMethods: ['generateContent'] }],
      nextPageToken: 'page-2',
    });
    assert.equal(page, 'page-2');
    return Response.json({ models: [
      { name: 'models/gemini-b', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/embedding', supportedGenerationMethods: ['embedContent'] },
    ] });
  });
  assert.deepEqual(gemini, ['gemini-a', 'gemini-b']);
});

test('translation sends the chosen model and parses the provider-specific response', async () => {
  const item = { key: 'welcome', text: 'Hello {{name}}', target: 'tr-TR' };
  const text = 'Merhaba {{name}}';
  const cases: { connection: TranslationConnection; path: string; response: object }[] = [
    {
      connection: { service: 'DeepL', key: 'fixture:fx', model: 'prefer_quality_optimized' },
      path: 'https://api-free.deepl.com/v2/translate',
      response: { translations: [{ text }] },
    },
    {
      connection: { service: 'OpenRouter', key: 'fixture', model: 'test/model' },
      path: 'https://openrouter.ai/api/v1/chat/completions',
      response: { choices: [{ finish_reason: 'stop', message: { content: text } }] },
    },
    {
      connection: { service: 'OpenAI API', key: 'fixture', model: 'gpt-5-mini' },
      path: 'https://api.openai.com/v1/chat/completions',
      response: { choices: [{ finish_reason: 'stop', message: { content: text } }] },
    },
    {
      connection: { service: 'Gemini API', key: 'fixture', model: 'gemini-2.5-flash' },
      path: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
      response: { candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'thought' }, { text }] } }] },
    },
  ];
  for (const { connection, path, response } of cases) {
    const result = await translateText(connection, item, 'en-US', async (url, init) => {
      assert.equal(url, path);
      assert.equal(init?.method, 'POST');
      assert.ok(String(init?.body).includes(item.text));
      const body = JSON.parse(String(init?.body));
      if (connection.service === 'DeepL') {
        assert.equal(body.model_type, connection.model);
        assert.equal(body.target_lang, 'TR');
      } else if (connection.service !== 'Gemini API') {
        assert.equal(body.model, connection.model);
      }
      return Response.json(response);
    });
    assert.equal(result, text);
  }
  await assert.rejects(translateText(cases[0]!.connection, item, 'en-US',
    async () => Response.json({ translations: [{ text: 'Merhaba' }] })), /placeholders/);
  await assert.rejects(translateText(cases[2]!.connection, item, 'en-US',
    async () => Response.json({ choices: [{ finish_reason: 'length', message: { content: text } }] })), /Incomplete/);
});

test('a failed request keeps completed translations and leaves other catalogs intact', async t => {
  const root = await mkdtemp(join(tmpdir(), 'translation-resume-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'i18n'));
  const source = '{"seo.home.title":"Home","seo.home.description":"Description"}';
  await writeFile(join(root, 'i18n/en.json'), source);
  const model = await catalogs(root, i18n);
  let calls = 0;
  await assert.rejects(applyTranslations(model, 'en', missingItems(model, 'en'),
    { service: 'DeepL', key: 'fixture' }, async () => {
      if (++calls === 1) return Response.json({ translations: [{ text: 'Ana sayfa' }] });
      return new Response('', { status: 429 });
    }), /429/);
  assert.equal(await readFile(join(root, 'i18n/en.json'), 'utf8'), source);
  const next = await catalogs(root, i18n);
  assert.equal(next.files.get('tr')?.['seo.home.title'], 'Ana sayfa');
  assert.deepEqual(missingItems(next, 'en').map(item => item.key), ['seo.home.description']);
});

test('page translations use the application catalogs and preserve nested values', async t => {
  const root = await mkdtemp(join(tmpdir(), 'page-catalog-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'public/i18n');
  await mkdir(dir, { recursive: true });
  await mkdir(join(root, 'src'));
  await writeFile(join(root, 'package.json'), JSON.stringify({ dependencies: { '@ngx-translate/core': '18' } }));
  await writeFile(join(root, 'src/home.html'), [
    '<h1 translate="home.title">Choose your earbuds</h1>',
    "<p>{{ 'home.greeting' | translate }}</p>",
    "<p>{{ 'home.existing' | translate }}</p>",
  ].join('\n'));
  await writeFile(join(dir, 'en.json'), JSON.stringify({ home: { greeting: 'Hello {{name}}', existing: 'Existing' } }));
  await writeFile(join(dir, 'tr.json'), JSON.stringify({ home: { existing: 'Var olan' } }));
  const config = { ...i18n, pages: {} };
  const model = await catalogs(root, config);
  assert.equal(model.directory, 'public/i18n');
  const items = missingItems(model, 'en');
  assert.deepEqual(items, [
    { key: 'home.greeting', text: 'Hello {{name}}', target: 'tr' },
    { key: 'home.title', text: 'Choose your earbuds', target: 'tr' },
  ]);

  await applyTranslations(model, 'en', items, { service: 'DeepL', key: 'fixture' }, async (_url, init) => {
    const [text] = JSON.parse(String(init?.body)).text;
    return Response.json({ translations: [
      { text: text === 'Hello {{name}}' ? 'Merhaba {{name}}' : 'Kulakligini sec' },
    ] });
  });
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'tr.json'), 'utf8')), {
    home: { existing: 'Var olan', title: 'Kulakligini sec', greeting: 'Merhaba {{name}}' },
  });
  assert.deepEqual(missingItems(await catalogs(root, config), 'en'), []);
});

test('Angular Localize literals populate an existing Angular JSON translation envelope', async t => {
  const root = await mkdtemp(join(tmpdir(), 'angular-localize-catalog-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src'));
  await mkdir(join(root, 'messages'));
  await writeFile(join(root, 'src/home.ts'), 'const greeting = $localize`:@@home.greeting:Welcome!`;');
  await writeFile(join(root, 'messages/tr.json'), '{"locale":"tr","translations":{}}');
  const model = await catalogs(root, { ...i18n, pages: {}, catalogDir: 'messages', provider: 'angular-localize' });
  assert.equal(model.files.get('en')?.['home.greeting'], 'Welcome!');
  model.files.get('tr')!['home.greeting'] = 'Hos geldiniz!';
  await model.save(['tr']);
  assert.deepEqual(JSON.parse(await readFile(join(root, 'messages/tr.json'), 'utf8')), {
    locale: 'tr', translations: { 'home.greeting': 'Hos geldiniz!' },
  });
  await assert.rejects(catalogs(root, { ...i18n, catalogDir: '../outside' }), /inside the workspace/);
});

test('opt-in CLI UI extraction feeds application text to translation without editing templates', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ui-extract-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src'));
  await mkdir(join(root, '.ngx-seo-kit'));
  await writeFile(join(root, '.ngx-seo-kit/languages.json'), '["en","tr"]');
  const template = [
    '<main>',
    '<h1 id="hero-title">Your sound.<br><em>Your desktop.</em></h1>',
    '<p>Music &amp; audio</p>',
    '<a href="#settings">Settings</a><button type="button">Download</button>',
    '<label for="name">Your name</label><input id="name" placeholder="Not tag text">',
    '<ul><li>Low latency</li></ul>',
    '<div hidden><p>Hidden message</p></div>',
    '<style>.example { color: red }</style><script>const message = "Ignore";</script>',
    '<p i18n="@@existing">Already marked</p><span translate="existing.key">Already translated</span>',
    '<div>{{ expression }}</div>',
    '@if (show) { <small>Help</small> }',
    '</main>',
  ].join('\n');
  await writeFile(join(root, 'src/page.html'), template);
  await writeFile(join(root, 'src/inline.ts'), "@Component({template:'<footer>Contact us</footer>'})\nclass Inline {}");
  const cli = resolve('dist/src/cli.js');
  function extract(...args: string[]) {
    const result = spawnSync(process.execPath, [cli, 'i18n', 'extract', ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  }
  assert.match(extract(), /Extracted 0 keys/);
  const output = extract('--ui-text');
  assert.match(output, /src\/page\.html:2 .*Your desktop/);
  assert.match(output, /Visible UI text keys: 9/);
  assert.equal(await readFile(join(root, 'src/page.html'), 'utf8'), template);
  const settings = { ...i18n, pages: {} };
  const followUp = await catalogs(root, settings);
  const expected = [
    'Your sound.', 'Your desktop.', 'Music & audio', 'Settings', 'Download',
    'Your name', 'Low latency', 'Help', 'Contact us',
  ];
  const items = missingItems(followUp, 'en');
  assert.deepEqual(items.map(item => item.text).sort(), expected.sort());
  const first = items.find(item => item.text === 'Download')!;
  followUp.files.get('tr')![first.key] = 'Indir';
  await followUp.save(['tr']);
  extract('--ui-text');
  const after = await catalogs(root, settings);
  assert.equal(after.files.get('tr')?.[first.key], 'Indir');
  assert.equal(missingItems(after, 'en').length, 8);
});

test('extracts template-bound component arrays for both raw UI text and translated keys', async t => {
  const root = await mkdtemp(join(tmpdir(), 'ts-bound-extract-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src/app'), { recursive: true });
  await writeFile(
    join(root, 'src/app/faq.html'),
    '@for (item of questions; track item.q) { <details><summary>{{item.q}}</summary><p>{{item.a}}</p></details> }\n' +
    '@for (item of wired; track item.q) { <details><summary>{{item.q | translate}}</summary><p>{{item.a | translate}}</p></details> }',
  );
  await writeFile(
    join(root, 'src/app/faq.ts'),
    [
      "@Component({ selector: 'app-faq', templateUrl: './faq.html' })",
      'export class Faq {',
      "  protected readonly repo = 'https://example.com/repo';",
      '  protected readonly questions = [',
      "    { q: 'Is it free?', a: 'Yes, open source.' },",
      '  ];',
      '  protected readonly wired = [',
      "    { q: 'faq.1.q', a: 'faq.1.a' },",
      '  ];',
      '}',
    ].join('\n'),
  );

  const keyOnly = await catalogs(root, { ...i18n, pages: {}, provider: 'ngx-translate' });
  assert.ok(keyOnly.keys.has('faq.1.q'));
  assert.ok(keyOnly.keys.has('faq.1.a'));
  assert.equal(keyOnly.uiText.length, 0);

  const withUi = await catalogs(root, { ...i18n, pages: {}, provider: 'ngx-translate', includeUiText: true });
  assert.deepEqual(
    withUi.uiText.map(item => item.text).sort(),
    ['Is it free?', 'Yes, open source.'],
  );
  assert.ok(withUi.uiText.every(item => !item.text.includes('https://example.com')));
});

test('extracts visible text inside @switch/@case blocks and interpolated sentences while skipping translated ones', async t => {
  const root = await mkdtemp(join(tmpdir(), 'switch-interp-extract-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src/app'), { recursive: true });
  await writeFile(
    join(root, 'src/app/modes.html'),
    [
      '<h3>',
      '  @switch (mode()) {',
      '    @case (0) { Quiet the room. }',
      '    @case (1) { {{ \'modes.adapt\' | translate }} }',
      '    @default { Let the room in. }',
      '  }',
      '</h3>',
      '<p>Explore the {{ devices.length }} models we support.</p>',
      '<p>{{ \'already.wired\' | translate: { count: devices.length } }}</p>',
    ].join('\n'),
  );

  const model = await catalogs(root, { ...i18n, pages: {}, provider: 'ngx-translate', includeUiText: true });
  assert.ok(model.keys.has('modes.adapt'));
  assert.ok(model.keys.has('already.wired'));
  assert.deepEqual(
    model.uiText.map(item => item.text).sort(),
    ['Explore the {{ devices.length }} models we support.', 'Let the room in.', 'Quiet the room.'],
  );
});

test('presetLocales are all valid canonical BCP-47 tags and missingItems filters by selected targets', async t => {
  assert.ok(presetLocales.length >= 60);
  assert.deepEqual(validateLocales([...presetLocales]), [...presetLocales]);

  const root = await mkdtemp(join(tmpdir(), 'target-filter-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'i18n'));
  await writeFile(join(root, 'i18n/en-US.json'), '{"home.title":"Hello"}');
  const model = await catalogs(root, {
    defaultLocale: 'en-US',
    locales: ['en-US', 'tr-TR', 'de-DE', 'ja-JP'],
    pages: {},
  });
  assert.deepEqual(
    missingItems(model, 'en-US', ['tr-TR', 'ja-JP']).map(item => item.target),
    ['tr-TR', 'ja-JP'],
  );
});
