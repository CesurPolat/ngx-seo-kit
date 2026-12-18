import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileExists, findConfig, loadConfig, validateConfig } from './config.js';
import { languageIndex, type SeoI18n } from '../languages.js';
import { readCatalog } from './catalog-json.js';
import {
  extractComponentBoundData,
  extractComponentTemplateUrl,
  extractUiText,
  type UiText,
} from './ui-text.js';
import { loadLocales } from './language-settings.js';
import type { NgxSeoConfig } from '../types.js';
import type { SeoMetadata } from '../metadata/types.js';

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

async function findCatalogDir(root: string, configured?: string) {
  if (configured !== undefined) {
    if (typeof configured !== 'string' || !configured.trim() || isAbsolute(configured))
      throw Error('i18n catalogDir must be a workspace-relative directory.');
    const path = relative(root, resolve(root, configured));
    if (!path || path === '..' || path.startsWith('..' + sep) || isAbsolute(path))
      throw Error('i18n catalogDir must be inside the workspace.');
    return path.split(sep).join('/');
  }
  for (const dir of ['i18n', 'public/i18n', 'src/assets/i18n']) {
    if (await fileExists(resolve(root, dir))) return dir;
  }
  return 'i18n';
}

function templateMessages(text: string, sources: SourceProvider[]) {
  const messages = new Map<string, string>();
  const tags = /<([a-z][\w-]*)\b([^<>]*)>([^<>]*)<\/\1\s*>/gi;
  for (const [, , attributes, value] of text.replace(/<!--[\s\S]*?-->/g, '').matchAll(tags)) {
    if (!value?.trim() || value.includes('{{')) continue;
    const key = sources.includes('angular-localize')
      ? attributes?.match(/(?:^|\s)i18n\s*=\s*(["'])[^"']*?@@([\w.-]+)\1/)?.[2]
      : undefined;
    const translate = sources.includes('ngx-translate')
      ? attributes?.match(/(?:^|\s)translate\s*=\s*(["'])([\w.-]+)\1/)?.[2]
      : undefined;
    const id = key ?? translate;
    if (id) messages.set(id, value.trim());
  }
  return messages;
}

function localizeMessages(text: string, name: string) {
  const messages = new Map<string, string>();
  const ast = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  function visit(node: ts.Node) {
    if (ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && node.tag.text === '$localize'
      && ts.isNoSubstitutionTemplateLiteral(node.template)) {
      const match = node.template.text.match(/^:[^:]*?@@([\w.-]+):([\s\S]+)$/);
      if (match?.[2]?.trim()) messages.set(match[1]!, match[2]);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return messages;
}

type CatalogSettings = SeoI18n & { templateLocale?: string; includeUiText?: boolean };

export async function catalogs(root: string, config: CatalogSettings, selected?: string) {
  const provider = config.provider;
  if (provider !== undefined && provider !== 'none' && !Object.hasOwn(providers, provider))
    throw Error('Unknown i18n provider: ' + provider);
  const sources = provider === undefined ? await detectProviders(root) : provider === 'none' ? [] : [provider];
  const patterns = sources.flatMap(source => providers[source]);
  languageIndex({ ...config, pages: {} }, 'https://example.com');
  const directory = await findCatalogDir(root, config.catalogDir);
  const dir = resolve(root, directory);
  const sourceMessages: Record<string, string> = Object.create(null);
  const layouts = new Map<string, ReturnType<typeof readCatalog>>();
  const keys = new Set<string>();
  const uiText = new Map<string, UiText>();
  const originals = new Map<string,string>();
  const files = new Map<string, Record<string,string>>();
  for (const page of Object.keys(config.pages))
    for (const field of ['title','description']) keys.add('seo.' + page + '.' + field);
  const src = resolve(root, 'src');
  for (const name of patterns.length || config.includeUiText ? await readdir(src, {recursive:true}).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e;
    return [];
  }) : []) {
    if (!/\.(html|ts)$/.test(name) || name.endsWith('.spec.ts')) continue;
    const text = await readFile(resolve(src,name),'utf8');
    for (const pattern of patterns) for (const match of text.matchAll(pattern)) keys.add(match[1]!.trim());
    const marked = templateMessages(text, sources);
    if (config.includeUiText) {
      for (const message of extractUiText(name, text)) {
        uiText.set(message.key, message);
        marked.set(message.key, message.text);
      }
    }
    if (name.endsWith('.ts') && text.includes('@Component')) {
      const templateUrl = extractComponentTemplateUrl(name, text);
      let companionHtml: string | undefined;
      if (templateUrl) {
        const htmlPath = resolve(dirname(resolve(src, name)), templateUrl);
        companionHtml = await readFile(htmlPath, 'utf8').catch(() => undefined);
      }
      const bound = extractComponentBoundData(name, text, companionHtml);
      for (const item of bound.keys) {
        if (sources.includes(item.provider)) keys.add(item.key);
      }
      if (config.includeUiText) {
        for (const message of bound.uiText) {
          uiText.set(message.key, message);
          marked.set(message.key, message.text);
        }
      }
    }
    if (name.endsWith('.ts') && sources.includes('angular-localize') && text.includes('$localize')) {
      for (const [key, value] of localizeMessages(text, name)) marked.set(key, value);
    }
    for (const [key, value] of marked) {
      if (sourceMessages[key] !== undefined && sourceMessages[key] !== value)
        throw Error('Conflicting source text for ' + key + '. Use unique keys for different messages.');
      sourceMessages[key] = value;
      keys.add(key);
    }
  }
  for (const locale of config.locales) {
    const raw = await readFile(resolve(dir,locale+'.json'),'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
      return '{}';
    });
    originals.set(locale,raw);
    const layout = readCatalog(raw, locale);
    layouts.set(locale, layout);
    const seed = locale === (config.templateLocale ?? config.defaultLocale) ? sourceMessages : undefined;
    const values = Object.assign(Object.create(null), seed, config.catalogs?.[locale], layout.values);
    if (seed) for (const [key, value] of Object.entries(seed)) {
      if (!values[key]?.trim()) values[key] = value;
    }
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
    const sourceLayout = layouts.get(config.defaultLocale)!;
    const contents = locales.map(locale => {
      const layout = layouts.get(locale)!;
      const content = layout.render(files.get(locale)!, sourceLayout.paths, layout.nested || sourceLayout.nested);
      return { locale, content };
    });
    await mkdir(dir, { recursive: true });
    for (const { locale, content } of contents) {
      const temporary = resolve(dir, '.' + locale + '-' + randomUUID() + '.tmp');
      try {
        await writeFile(temporary, content, { flag: 'wx' });
        await rename(temporary, resolve(dir, locale + '.json'));
      } finally {
        await rm(temporary, { force: true });
      }
      originals.set(locale, content);
      layouts.set(locale, readCatalog(content, locale));
    }
  }
  if (selected) {
    if (!files.has(selected)) throw Error('Unknown locale: ' + selected);
    for (const locale of files.keys()) if (locale !== selected) files.delete(locale);
  }
  return { directory, files, keys, missing, save, uiText: [...uiText.values()] };
}

export function catalogSettings(metadata: SeoMetadata | undefined, locales: string[]): CatalogSettings {
  const settings: CatalogSettings = { ...metadata?.i18n, locales, defaultLocale: locales[0]!, pages: metadata?.i18n?.pages ?? {} };
  const source = metadata?.i18n?.defaultLocale ?? metadata?.locale?.replaceAll('_', '-') ?? locales[0]!;
  settings.templateLocale = source;
  if (metadata && !metadata.i18n) {
    settings.catalogs = { [source]: {
      'seo.home.title': metadata.title,
      'seo.home.description': metadata.description ?? '',
    } };
  }
  return settings;
}

export async function runI18n(gui: boolean, path?: string, language = '*', includeUiText = false) {
  const file = path ?? await findConfig(process.cwd());
  let config: NgxSeoConfig | undefined;
  if (file) {
    const loaded = await loadConfig(resolve(file));
    validateConfig(loaded, file);
    config = loaded;
  }
  const metadata = config?.metadata;
  const locales = await loadLocales(metadata?.i18n, metadata?.locale);
  const settings = { ...catalogSettings(metadata, locales), includeUiText };
  const model = await catalogs(process.cwd(), settings, language === '*' ? undefined : language);
  if (!gui) {
    await saveExtraction(model, includeUiText);
    return;
  }
  await editCatalogs(model);
}

export async function saveExtraction(model: Awaited<ReturnType<typeof catalogs>>, includeUiText = false) {
  if (model.keys.size) await model.save();
  console.log('Extracted ' + model.keys.size + ' keys per locale in ' + model.directory + '. Missing values: ' + model.missing.length);
  if (includeUiText) {
    console.log('Visible UI text keys: ' + model.uiText.length);
    for (const { file, line, key, text } of model.uiText) {
      console.log('  src/' + file + ':' + line + ' | ' + key + ' | ' + text);
    }
  }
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
