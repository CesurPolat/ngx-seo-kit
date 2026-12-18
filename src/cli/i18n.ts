import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { findConfig, loadConfig, validateConfig } from './config.js';
import type { SeoI18n } from '../languages.js';

const providers = {
  'ngx-translate': [
    /['"]([^'"\n]+)['"]\s*\|\s*translate\b/g,
    /(?:\.instant|translateService\.get)\(\s*['"]([^'"\n]+)['"]/g,
    /\btranslate=["']([^"']+)["']/g,
    /<[^>]+\stranslate\s*>([^<]+)</g,
  ],
  transloco: [
    /['"]([^'"\n]+)['"]\s*\|\s*transloco\b/g,
    /(?:\.translate|\.selectTranslate|\bt)\(\s*['"]([^'"\n]+)['"]/g,
    /\btransloco=["']([^"']+)["']/g,
  ],
  'angular-localize': [/@@([\w.-]+)/g],
};

type SourceProvider = keyof typeof providers;

export async function detectProviders(root: string): Promise<SourceProvider[]> {
  const raw = await readFile(resolve(root, 'package.json'), 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return '{}';
  });
  const pkg = JSON.parse(raw);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies };
  const found: SourceProvider[] = [];
  if (deps['@ngx-translate/core']) found.push('ngx-translate');
  if (deps['@jsverse/transloco'] || deps['@ngneat/transloco']) found.push('transloco');
  if (deps['@angular/localize']) found.push('angular-localize');
  return found;
}

export async function catalogs(root: string, config: SeoI18n, selected?: string) {
  const provider = config.provider;
  if (provider !== undefined && provider !== 'none' && !Object.hasOwn(providers, provider))
    throw Error('Unknown i18n provider: ' + provider);
  const sources = provider === undefined ? await detectProviders(root) : provider === 'none' ? [] : [provider];
  const patterns = sources.flatMap(source => providers[source]);
  const dir = resolve(root, 'i18n');
  const keys = new Set<string>();
  const originals = new Map<string,string>();
  const files = new Map<string, Record<string,string>>();
  for (const page of Object.keys(config.pages))
    for (const field of ['title','description']) keys.add('seo.' + page + '.' + field);
  const src = resolve(root, 'src');
  for (const name of patterns.length ? await readdir(src, {recursive:true}).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e;
    return [];
  }) : []) {
    if (!/\.(html|ts)$/.test(name) || name.endsWith('.spec.ts')) continue;
    const text = await readFile(resolve(src,name),'utf8');
    for (const pattern of patterns) for (const match of text.matchAll(pattern)) keys.add(match[1]!.trim());
  }
  for (const locale of config.locales) {
    const raw = await readFile(resolve(dir,locale+'.json'),'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
      return '{}';
    });
    originals.set(locale,raw);
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data) || Object.values(data).some(v => typeof v !== 'string'))
      throw Error('Expected a flat string catalog for ' + locale);
    const values = Object.assign(Object.create(null),config.catalogs?.[locale],data);
    files.set(locale,values);
    Object.keys(values).forEach(key => keys.add(key));
  }
  const missing: string[] = [];
  for (const [locale,data] of files) for (const key of keys) {
    data[key] ??= '';
    if (!data[key].trim()) missing.push(locale + ': ' + key);
  }
  async function save(locales: readonly string[] = [...files.keys()]) {
    for (const locale of locales) {
      if (!files.has(locale)) throw Error('Unknown locale: ' + locale);
      const disk = await readFile(resolve(dir,locale+'.json'),'utf8').catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e;
        return '{}';
      });
      if (disk !== originals.get(locale)) throw Error('Catalog changed on disk. Reload before saving.');
    }
    await mkdir(dir,{recursive:true});
    for (const locale of locales) {
      const content = JSON.stringify(files.get(locale), null, 2) + '\n';
      const temporary = resolve(dir, '.' + locale + '-' + randomUUID() + '.tmp');
      try {
        await writeFile(temporary, content, { flag: 'wx' });
        await rename(temporary, resolve(dir, locale + '.json'));
      } finally {
        await rm(temporary, { force: true });
      }
      originals.set(locale, content);
    }
  }
  if (selected) {
    if (!files.has(selected)) throw Error('Unknown locale: ' + selected);
    for (const locale of files.keys()) if (locale !== selected) files.delete(locale);
  }
  return {files,keys,missing,save};
}

export async function runI18n(gui: boolean, path?: string, language = '*') {
  const file = path ?? await findConfig(process.cwd());
  if (!file) throw Error('Missing SEO config');
  const config = await loadConfig(resolve(file));
  validateConfig(config,file);
  if (!config.metadata?.i18n) throw Error('Set metadata.i18n first.');
  const model = await catalogs(process.cwd(), config.metadata.i18n, language === '*' ? undefined : language);
  if (!gui) {
    await model.save();
    console.log('Extracted ' + model.keys.size + ' keys per locale.');
    return;
  }
  await editCatalogs(model);
}

export async function editCatalogs(model: Awaited<ReturnType<typeof catalogs>>, open?: (url: string) => void) {
  const escape = (s: string) => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const cells: [Record<string,string>,string][] = [];
  const rows = [...model.keys].map(key => '<tr><th>'+escape(key)+[...model.files.values()].map(data =>
    '<td><textarea name="'+cells.push([data,key])+'">'+escape(data[key]!)+'</textarea>').join('')).join('');
  const html = '<!doctype html><meta charset=utf-8><title>Translations</title><style>body{font:16px system-ui;margin:3%;color:#17344a}table{width:100%;text-align:left}th,td{padding:8px;background:#eff6fa}textarea{width:98%;font:inherit}button{position:sticky;bottom:1rem;background:#006859;color:white;padding:12px 32px;border:0}</style><h1>Translations</h1><form method=post><table><tr><th>Key'+
    [...model.files.keys()].map(l => '<th>'+escape(l)).join('')+rows+'</table><button>Save translations</button></form>';
  const token = '/'+randomUUID();
  const server = createServer(async (req,res) => {
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'");
    if (req.url !== token || req.headers.host !== host) return res.writeHead(404).end();
    if (req.method === 'GET') return res.end(html);
    if (req.method !== 'POST' || req.headers.origin !== 'http://'+host) return res.writeHead(403).end();
    try {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 10000000) return res.writeHead(413).end();
      }
      const values = new URLSearchParams(body);
      if (cells.some((_,i) => !values.has(String(i+1)))) return res.writeHead(400).end();
      cells.forEach(([data,key],i) => { data[key] = values.get(String(i+1))!.replaceAll('\r\n','\n'); });
      await model.save();
      res.end('Translations saved. You can close this tab.');
      server.close();
    } catch { res.writeHead(500).end('Save failed. Check file permissions.'); }
  });
  let host = '';
  server.listen(0,'127.0.0.1',() => {
    const addr = server.address();
    if (!addr || typeof addr === 'string') return;
    host = '127.0.0.1:'+addr.port;
    const url = 'http://'+host+token;
    if (open) return open(url);
    console.log(url);
    const win = process.platform === 'win32';
    spawn(win ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open',
      win ? ['url.dll,FileProtocolHandler',url] : [url], {windowsHide:true,stdio:'ignore'}).on('error',()=>{});
  });
}
