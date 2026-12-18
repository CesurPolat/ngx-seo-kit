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

export async function chooseLocales(current:string[], configured:string[] = []) {
  const codes = new Set([...current,...configured,...'en-US tr-TR de-DE fr-FR es-ES it-IT pt-BR pt-PT nl-NL pl-PL ru-RU uk-UA ar-SA ja-JP ko-KR zh-CN zh-TW hi-IN id-ID vi-VN sv-SE el-GR fa-IR az-AZ'.split(' ')]);
  const names = new Intl.DisplayNames(['en'],{type:'language'});
  const locales = await checkbox<string>({
    message:'Supported languages | Space to toggle, Enter to continue',
    choices:[...codes].map(code=>({name:names.of(code)+' ('+code+')',value:code,checked:current.includes(code)})),
    validate: values=>values.length>0 || 'Choose at least one language.',
  });
  const action = await select({message:'Source language',choices:[
    ...locales.map(value=>({name:value,value})),
    {name:'Add other locale codes',value:'custom'},
    {name:'Back without saving',value:'back'},
  ]});
  if (action === 'back') return current;
  if (action === 'custom') {
    const extra = await input({message:'Additional locales (comma separated)',validate:value=>{
      try {validateLocales([...locales,...value.split(',').map(v=>v.trim())]);return true;}
      catch {return 'Use distinct locale codes such as en-GB,fr-CA.';}
    }});
    locales.push(...extra.split(',').map(v=>v.trim()));
  }
  validateLocales(locales);
  const source = action === 'custom' ? await select<string>({message:'Source language',choices:locales}) : action;
  const ordered = [source,...locales.filter(v=>v!==source)];
  await mkdir('.ngx-seo-kit',{recursive:true});
  await writeFile(file,JSON.stringify(ordered,null,2)+'\n');
  return ordered;
}
