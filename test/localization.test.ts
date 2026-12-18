import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalBusinessJsonLd, generateSitemap, runSeoCheck } from '../src/index.js';
import { catalogs, editCatalogs } from '../src/cli/i18n.js';
import { SeoMetadataRuntime } from '../src/metadata/runtime.js';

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
  assert.equal(model.missing.length,10);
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
