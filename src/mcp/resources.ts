import { readFile } from 'node:fs/promises';
import { CATEGORY_DEFINITIONS } from '../audit/scoring.js';
import { findConfig } from '../cli/config.js';
import { getProjectStatus } from '../project-status/index.js';
import type { McpResourceDefinition } from './types.js';

export const MCP_RESOURCE_DEFINITIONS: readonly McpResourceDefinition[] = [
  {
    uri: 'ngx-seo-kit://config',
    name: 'Active SEO Config',
    description: 'Contents of the active seo.config.ts (or .js/.mjs) in the workspace.',
    mimeType: 'text/plain',
  },
  {
    uri: 'ngx-seo-kit://status',
    name: 'Angular Project Status',
    description: 'Detected Angular version, SSR/prerender status, projects, and targets.',
    mimeType: 'application/json',
  },
  {
    uri: 'ngx-seo-kit://rules',
    name: 'Audit Categories & Myth Guardrails',
    description: 'Audit scoring categories, weights, and zero-penalty SEO myth guardrails.',
    mimeType: 'application/json',
  },
];

export async function readMcpResource(
  uri: string,
  workspaceCwd: string,
): Promise<{ uri: string; mimeType: string; text: string }> {
  if (uri === 'ngx-seo-kit://config') {
    const configPath = await findConfig(workspaceCwd);
    if (!configPath) {
      return {
        uri,
        mimeType: 'text/plain',
        text: 'No seo.config.ts found in workspace. Run "npx ngx-seo-kit init" to create one.',
      };
    }
    const text = await readFile(configPath, 'utf8');
    return { uri, mimeType: 'text/plain', text };
  }

  if (uri === 'ngx-seo-kit://status') {
    const status = await getProjectStatus(workspaceCwd);
    return {
      uri,
      mimeType: 'application/json',
      text: JSON.stringify(status, null, 2),
    };
  }

  if (uri === 'ngx-seo-kit://rules') {
    return {
      uri,
      mimeType: 'application/json',
      text: JSON.stringify(
        {
          categories: CATEGORY_DEFINITIONS,
          scoreCaps: {
            criticalFindingMaxScore: 59,
            highFindingMaxScore: 84,
          },
          zeroPenaltyMyths: [
            'Missing /llms.txt (ignored by Google Search)',
            'Artificial 150-word AI chunking',
            'Strict word-count quotas (only empty <50-word CSR shells fail)',
            'Retired FAQPage rich results (May 2026)',
            'Sitemap <priority> and <changefreq>',
            'rel="next" / rel="prev"',
          ],
        },
        null,
        2,
      ),
    };
  }

  throw new Error(`Unknown resource URI "${uri}".`);
}
