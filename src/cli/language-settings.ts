import checkbox from '@inquirer/checkbox';
import confirm from '@inquirer/confirm';
import input from '@inquirer/input';
import select from '@inquirer/select';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { languageIndex, type SeoI18n } from '../languages.js';

const packages = {
  'ngx-translate':'@ngx-translate/core',
  transloco:'@jsverse/transloco',
  'angular-localize':'@angular/localize',
};
export async function installProvider(provider: keyof typeof packages) {
  const pkg = JSON.parse(await readFile('package.json','utf8').catch((e:NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e;
    return '{}';
  }));
  let name = packages[provider];
  if (provider === 'angular-localize') {
    const major = String(pkg.dependencies?.['@angular/core'] ?? pkg.devDependencies?.['@angular/core']).match(/\d+/)?.[0];
    if (major) name += '@' + major;
  }
  if (!await confirm({message:'Not installed. Run npm install ' + name + '?',default:false})) return false;
  const win = process.platform === 'win32';
  const code = await new Promise<number|null>((done,fail) => {
    const child = spawn(win ? 'cmd.exe' : 'npm',win ? ['/d','/s','/c','npm','install',name] : ['install',name],{stdio:'inherit'});
    child.once('error',fail);
    child.once('exit',done);
  });
  if (code !== 0) throw Error('npm install failed. Provider unchanged.');
  return true;
}

const file = '.ngx-seo-kit/languages.json';
export function validateLocales(locales: string[]) {
  if (!Array.isArray(locales) || !locales.length || locales.some(v=>typeof v !== 'string')) throw Error('Invalid language list.');
  languageIndex({locales,defaultLocale:locales[0]!,pages:{}},'https://example.com');
  return locales;
}

export async function loadLocales(base?: SeoI18n, locale?: string) {
  const saved = await readFile(file,'utf8').catch((e:NodeJS.ErrnoException)=>{
    if(e.code !== 'ENOENT') throw e;
    return '';
  });
  return saved ? validateLocales(JSON.parse(saved)) : base ?
    [base.defaultLocale,...base.locales.filter(l=>l!==base.defaultLocale)] : [locale?.replaceAll('_','-') || 'en-US'];
}

export const presetLocales = [
  'en-US', 'en-GB', 'en-AU', 'en-CA',
  'tr-TR', 'de-DE', 'de-AT', 'de-CH',
  'fr-FR', 'fr-CA', 'es-ES', 'es-MX', 'es-419',
  'it-IT', 'pt-BR', 'pt-PT', 'nl-NL', 'nl-BE',
  'pl-PL', 'ru-RU', 'uk-UA', 'cs-CZ', 'sk-SK',
  'ro-RO', 'hu-HU', 'bg-BG', 'hr-HR', 'sr-RS', 'sl-SI',
  'sv-SE', 'nb-NO', 'da-DK', 'fi-FI', 'is-IS',
  'el-GR', 'lt-LT', 'lv-LV', 'et-EE',
  'ca-ES', 'eu-ES', 'gl-ES', 'ga-IE',
  'ar-SA', 'ar-AE', 'ar-EG', 'he-IL', 'fa-IR', 'ur-PK',
  'az-AZ', 'kk-KZ', 'uz-UZ', 'ka-GE',
  'ja-JP', 'ko-KR', 'zh-CN', 'zh-TW', 'zh-HK',
  'hi-IN', 'bn-BD', 'ta-IN', 'id-ID', 'ms-MY', 'vi-VN', 'th-TH', 'fil-PH',
  'sw-KE', 'af-ZA',
] as const;

export async function chooseLocales(current:string[], configured:string[] = []) {
  const codes = new Set([...current, ...configured, ...presetLocales]);
  const names = new Intl.DisplayNames(['en'],{type:'language'});
  const locales = await checkbox<string>({
    message:'Supported languages | Space to toggle, Enter to continue',
    pageSize: 15,
    choices:[...codes].map(code=>({name:(names.of(code) ?? code)+' ('+code+')',value:code,checked:current.includes(code)})),
    validate: values=>values.length>0 || 'Choose at least one language.',
  });
  const action = await select({message:'Source language',choices:[
    ...locales.map(value=>({name:value,value})),
    {name:'Add other locale codes',value:'custom'},
    {name:'Back without saving',value:'back'},
  ]});
  if (action === 'back') return current;
  if (action === 'custom') {
    const parseExtra = (value: string) => value.split(',').map(v => v.trim()).filter(Boolean);
    const extra = await input({message:'Additional locales (comma separated)',validate:value=>{
      const added = parseExtra(value);
      if (!added.length) return 'Enter at least one locale code such as en-GB,fr-CA.';
      try {validateLocales([...locales,...added]);return true;}
      catch {return 'Use distinct locale codes such as en-GB,fr-CA.';}
    }});
    locales.push(...parseExtra(extra));
  }
  validateLocales(locales);
  const source = action === 'custom' ? await select<string>({message:'Source language',choices:locales}) : action;
  const ordered = [source,...locales.filter(v=>v!==source)];
  await mkdir('.ngx-seo-kit',{recursive:true});
  await writeFile(file,JSON.stringify(ordered,null,2)+'\n');
  return ordered;
}
