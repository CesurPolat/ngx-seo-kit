import { getProjectStatus } from '../project-status/index.js';
import { printCompletion } from './terminal.js';
import type { CommandResult } from './terminal.js';
import type { WebquirerQuestion } from '@cesur_polat/webquirer';

function splitDetail(detail: string) {
  const separator = detail.indexOf(': ');
  if (separator < 0) return { name: 'Details', description: detail };
  return { name: detail.slice(0, separator), description: detail.slice(separator + 2) };
}

export function commandResults(result: CommandResult) {
  const rows = result.details.map((line, index) => ({
    ...splitDetail(line), value: String(index),
  }));
  return {
    title: result.title,
    questions: [{
      type: 'select' as const, presentation: 'buttons' as const, name: 'resultView',
      message: 'Select a result to view or copy its value, or continue to the main menu.',
      required: true, default: 'menu',
      choices: [{ name: 'Back to main menu', value: 'menu' }, ...rows],
    }],
  };
}

export function resultValue(result: CommandResult, index: number) {
  const { name, description } = splitDetail(result.details[index]!);
  const lines = name === 'MCP JSON' ? [JSON.stringify(JSON.parse(description))] : description.split(/\r?\n/);
  const questions: WebquirerQuestion[] = lines.map((line, i) => ({
    type: 'input', name: 'copy' + i,
    message: lines.length === 1 ? name : name + ' (line ' + (i+1) + ')',
    default: line,
  }));
  questions.push({
    type: 'select', presentation: 'buttons', name: 'resultView', default: 'back',
    message: 'Copy the text above. Changes here are discarded.',
    choices: [{ name: 'Back to results', value: 'back' }, { name: 'Main menu', value: 'menu' }],
  });
  return { title: result.title, questions };
}

export async function angularStatus(directory = process.cwd()) {
  const status = await getProjectStatus(directory);
  return printCompletion('Angular project status', [
    `Angular: ${status.angularVersion ?? 'not detected'}`,
    `Angular CLI: ${status.cliVersion ?? 'not detected'}`,
    `Rendering: ${status.rendering}`,
    `SSR: ${status.ssr ? 'enabled' : 'disabled'}`,
    `Prerender: ${status.prerender ? 'enabled' : 'disabled'}`,
    ...(status.ssrSignals.length > 0 ? [`SSR detected by: ${status.ssrSignals.join(', ')}`] : []),
    ...(status.prerenderSignals.length > 0 ? [`Prerender detected by: ${status.prerenderSignals.join(', ')}`] : []),
    `Projects: ${status.projects.length > 0 ? status.projects.join(', ') : 'not detected'}`,
    `Targets: ${status.targets.length > 0 ? status.targets.join(', ') : 'not detected'}`,
  ]);
}
