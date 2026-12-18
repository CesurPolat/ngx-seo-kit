import checkbox from '@inquirer/checkbox';
import confirm from '@inquirer/confirm';
import input from '@inquirer/input';
import search from '@inquirer/search';
import select from '@inquirer/select';
import { mkdir, writeFile } from 'node:fs/promises';
import { installAgentSkill } from './skill-install.js';
import { printPanel, waitForKeypress } from './terminal.js';
import type { catalogs } from './i18n.js';
import {
  listTranslationModels, translateText, translationServices,
  type TranslationConnection, type TranslationItem,
} from './translation-api.js';

type Model = Awaited<ReturnType<typeof catalogs>>;
type Service = keyof typeof translationServices;

export function missingItems(model: Model, source: string, targets?: readonly string[]) {
  const allowed = targets ? new Set(targets) : undefined;
  const items: TranslationItem[] = [];
  for (const [target, data] of model.files) {
    if (target === source) continue;
    if (allowed && !allowed.has(target)) continue;
    for (const key of model.keys) {
      const text = model.files.get(source)?.[key];
      if (text?.trim() && !data[key]?.trim()) items.push({ target, key, text });
    }
  }
  return items;
}

async function chooseConnection(service: Service): Promise<TranslationConnection | undefined> {
  const settings = translationServices[service];
  const key = process.env[settings.keyEnv]?.trim();
  if (!key) throw Error('Set ' + settings.keyEnv + ' in the environment before using ' + service + '.');

  if (service === 'DeepL') {
    const model = await select<'default' | 'prefer_quality_optimized' | 'latency_optimized' | 'back'>({
      message: 'DeepL | Translation mode',
      choices: [
        { name: 'Service default', value: 'default' },
        { name: 'Prefer quality', value: 'prefer_quality_optimized' },
        { name: 'Optimize for latency', value: 'latency_optimized' },
        { name: 'Back', value: 'back' },
      ],
    });
    if (model === 'back') return;
    return model === 'default' ? { service, key } : { service, key, model };
  }

  let models: string[] = [];
  try {
    models = await listTranslationModels(service, key);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.log('Could not load ' + service + ' models. ' + message + '. You can enter an exact model ID.');
  }
  const configured = 'modelEnv' in settings ? process.env[settings.modelEnv]?.trim() : undefined;
  const preferred = service === 'Gemini API' ? configured?.replace(/^models\//, '') : configured;
  const ids = [...new Set([...(preferred ? [preferred] : []), ...models])];
  const model = await search<string>({
    message: service + ' | Search and select a model',
    source: term => [
      ...ids.filter(id => !term || id.toLowerCase().includes(term.toLowerCase())).map(id => ({
        name: id, value: id, ...(id === preferred ? { description: 'Configured model ID' } : {}),
      })),
      { name: 'Enter a model ID', value: ':manual' },
      { name: 'Back', value: ':back' },
    ],
  });
  if (model === ':back') return;
  const chosen = model === ':manual' ? await input({
    message: 'Model ID', default: preferred ?? '',
    validate: value => Boolean(value.trim()) || 'Enter an exact model ID.',
  }) : model;
  return { service, key, model: chosen.trim() };
}

export async function runTranslation(model: Model, source: string) {
  const allItems = missingItems(model, source);
  if (!allItems.length) {
    console.log('Nothing to translate. Fill source values in ' + source + ' and select at least one other language.');
    return;
  }
  const counts = new Map<string, number>();
  for (const item of allItems) counts.set(item.target, (counts.get(item.target) ?? 0) + 1);
  const availableTargets = [...counts.keys()];
  let selectedTargets = availableTargets;
  if (availableTargets.length > 1) {
    const names = new Intl.DisplayNames(['en'], { type: 'language' });
    selectedTargets = await checkbox<string>({
      message: 'Translate | Select target languages (Space to toggle, Enter to continue)',
      pageSize: 15,
      choices: availableTargets.map(code => ({
        name: (names.of(code) ?? code) + ' (' + code + ') — ' + counts.get(code) + ' missing',
        value: code,
        checked: true,
      })),
      validate: values => values.length > 0 || 'Choose at least one target language.',
    });
  }
  const items = missingItems(model, source, selectedTargets);
  const method = await select<Service | 'MCP' | 'AI Skill' | 'Back'>({
    message: 'Translate | Choose method',
    choices: ['DeepL', 'OpenRouter', 'OpenAI API', 'Gemini API', 'MCP', 'AI Skill', 'Back'] as const,
  });
  if (method === 'Back') return;
  if (method === 'MCP' || method === 'AI Skill') {
    await mkdir('.ngx-seo-kit', { recursive: true });
    const file = '.ngx-seo-kit/translation-job.json';
    await writeFile(file, JSON.stringify({ source, directory: model.directory, items }, null, 2) + '\n');
    if (method === 'AI Skill') await installAgentSkill({ preserveExisting: true });
    const targets = [...new Set(items.map(item => item.target))];
    const action = method === 'MCP'
      ? 'Call get_translation_job in this workspace.'
      : 'Use the ngx-seo-kit skill and read ' + file + '.';
    printPanel('TRANSLATION JOB READY | ' + method, [
      '  Job file    ' + file,
      '  Catalogs    ' + model.directory + '/<target>.json',
      '  Pending     ' + items.length + (items.length === 1 ? ' entry' : ' entries')
        + ' across ' + targets.length + (targets.length === 1 ? ' language' : ' languages'),
      '',
      '  COPY INTO YOUR AGENT',
      '  ' + action,
      '  Fill only blank translations. Preserve placeholders and existing values.',
      '',
      '  Status      Awaiting agent. No translations applied yet.',
    ]);
    await waitForKeypress();
    return;
  }
  const connection = await chooseConnection(method);
  if (!connection) return;
  const targets = [...new Set(items.map(item => item.target))];
  const modelLabel = connection.model ? ' using ' + connection.model : '';
  const approved = await confirm({
    message: 'Send ' + items.length + ' strings from ' + source + ' to ' + targets.join(', ')
      + ' via ' + method + modelLabel + '? API charges may apply.',
    default: false,
  });
  if (!approved) return;
  await applyTranslations(model, source, items, connection);
}

export async function applyTranslations(
  model: Model, source: string, items: TranslationItem[], connection: TranslationConnection, request = fetch,
) {
  const changed = new Set<string>();
  let completed = 0;
  try {
    for (const item of items) {
      const value = await translateText(connection, item, source, request);
      model.files.get(item.target)![item.key] = value;
      changed.add(item.target);
      completed++;
      console.log('[' + completed + '/' + items.length + '] ' + item.target + ' · ' + item.key);
    }
  } finally {
    if (changed.size) {
      await model.save([...changed]);
      console.log('Saved ' + completed + ' translations.');
    }
  }
}
