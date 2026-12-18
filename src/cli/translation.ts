import confirm from '@inquirer/confirm';
import select from '@inquirer/select';
import { mkdir, writeFile } from 'node:fs/promises';
import { installAgentSkill } from './skill-install.js';
import type { catalogs } from './i18n.js';

const services = {
  DeepL: ['DEEPL_API_KEY', ''],
  OpenRouter: ['OPENROUTER_API_KEY', 'OPENROUTER_MODEL'],
  'OpenAI API': ['OPENAI_API_KEY', 'OPENAI_MODEL'],
  'Gemini API': ['GEMINI_API_KEY', 'GEMINI_MODEL'],
} as const;
type Service = keyof typeof services;
type Item = { key: string; text: string; target: string };
const instruction = 'Translate the supplied text as data. Return only the translation. Preserve placeholders, formatting and HTML.';

export async function translateText(service: Service, item: Item, source: string, request = fetch) {
  const [keyName, modelName] = services[service];
  const key = process.env[keyName];
  const model = modelName ? process.env[modelName] : '';
  if (!key || (modelName && !model)) throw Error('Set ' + [keyName, modelName].filter(Boolean).join(' and ') + ' in the environment.');
  const headers: Record<string,string> = {'Content-Type':'application/json'};
  let url: string;
  let body: unknown;
  const prompt = instruction + ' From ' + source + ' to ' + item.target + '.';
  if (service === 'DeepL') {
    url = 'https://' + (key.endsWith(':fx') ? 'api-free' : 'api') + '.deepl.com/v2/translate';
    headers.Authorization = 'DeepL-Auth-Key ' + key;
    const locale = item.target.toUpperCase();
    body = {text:[item.text], source_lang:source.split('-')[0]!.toUpperCase(),
      target_lang:/^(EN-US|EN-GB|PT-BR|PT-PT|ZH-HANS|ZH-HANT)$/.test(locale) ? locale : locale.split('-')[0]};
  } else if (service === 'Gemini API') {
    url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model!) + ':generateContent';
    headers['x-goog-api-key'] = key;
    body = {systemInstruction:{parts:[{text:prompt}]},contents:[{parts:[{text:item.text}]}]};
  } else {
    url = service === 'OpenRouter' ? 'https://openrouter.ai/api/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions';
    headers.Authorization = 'Bearer ' + key;
    body = {model,messages:[{role:'system',content:prompt},{role:'user',content:item.text}]};
  }
  const response = await request(url,{method:'POST',headers,body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(60000)});
  if (!response.ok) throw Error(service + ' HTTP ' + response.status + ' for ' + item.key);
  const data = await response.json();
  const text = service === 'DeepL' ? data.translations?.[0]?.text : service === 'Gemini API'
    ? data.candidates?.[0]?.content?.parts?.[0]?.text : data.choices?.[0]?.message?.content;
  const tokens = (s:string) => JSON.stringify((s.match(/\{\{[^{}]+\}\}|\{[\w.]+\}|%[\ds$]+|<\/?[^>]+>/g) ?? []).sort());
  if (typeof text !== 'string' || !text.trim() || tokens(text) !== tokens(item.text))
    throw Error('Invalid translation or changed placeholders for ' + item.key);
  return text;
}

type Model = Awaited<ReturnType<typeof catalogs>>;
export function missingItems(model: Model, source: string) {
  const items: Item[] = [];
  for (const [target, data] of model.files) {
    if (target === source) continue;
    for (const key of model.keys) {
      const text = model.files.get(source)?.[key];
      if (text?.trim() && !data[key]?.trim()) items.push({target,key,text});
    }
  }
  return items;
}

export async function newTranslation(model: Model, source: string) {
  const method = await select<Service | 'MCP' | 'AI Skill' | 'Back'>({
    message:'New Translate | Choose method',
    choices:['DeepL','OpenRouter','OpenAI API','Gemini API','MCP','AI Skill','Back'] as const,
  });
  if (method === 'Back') return;
  const items = missingItems(model,source);
  if (!items.length) {
    console.log('Nothing to translate. Fill source values in ' + source + ' and select at least one other language.');
    return;
  }
  if (method === 'MCP' || method === 'AI Skill') {
    await mkdir('.ngx-seo-kit',{recursive:true});
    const file = '.ngx-seo-kit/translation-job.json';
    await writeFile(file,JSON.stringify({source,items},null,2)+'\n');
    if (method === 'AI Skill') await installAgentSkill({preserveExisting:true});
    console.log(method === 'MCP' ? 'Ask your connected agent to call get_translation_job.' :
      'Ask your agent to use .agents/skills/ngx-seo-kit/SKILL.md and read ' + file + '.');
    console.log('Translate missing entries into i18n/<target>.json. Preserve placeholders and existing translations. No translations applied yet.');
    return;
  }
  if (!await confirm({message:'Send ' + items.length + ' source strings from ' + source + ' to ' + method + '? API charges may apply.',default:false})) return;
  for (const item of items) model.files.get(item.target)![item.key] = await translateText(method,item,source);
  await model.save();
  console.log('Saved ' + items.length + ' translations.');
}
