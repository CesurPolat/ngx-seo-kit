import type { CrawlerStatus, RobotsAnalysis } from './types.js';

interface RobotsGroup {
  agents: string[];
  allows: string[];
  disallows: string[];
}

const SEARCH_BOTS: ReadonlyArray<{ bot: string; owner: string }> = [
  { bot: 'Googlebot', owner: 'Google Search / AIO / AI Mode' },
  { bot: 'OAI-SearchBot', owner: 'OpenAI ChatGPT Search' },
  { bot: 'Claude-SearchBot', owner: 'Anthropic Claude Search' },
  { bot: 'PerplexityBot', owner: 'Perplexity Search' },
  { bot: 'Applebot', owner: 'Apple Siri / Safari / Spotlight' },
];

const TRAINING_BOTS: ReadonlyArray<{ bot: string; owner: string }> = [
  { bot: 'GPTBot', owner: 'OpenAI Training' },
  { bot: 'Google-Extended', owner: 'Google Gemini/Vertex Training' },
  { bot: 'ClaudeBot', owner: 'Anthropic Training' },
  { bot: 'Applebot-Extended', owner: 'Apple Intelligence Training' },
  { bot: 'CCBot', owner: 'Common Crawl' },
  { bot: 'Bytespider', owner: 'ByteDance Training' },
  { bot: 'cohere-ai', owner: 'Cohere Training' },
];

const RENDER_ASSET_PATTERNS = [
  '.css',
  '.js',
  '/assets',
  '/media',
  '/images',
  '/static',
];

export function analyzeRobotsTxt(content: string | undefined): RobotsAnalysis {
  if (content === undefined) {
    return {
      present: false,
      blocksAll: false,
      blocksRenderAssets: [],
      sitemaps: [],
      searchBots: SEARCH_BOTS.map((entry) => ({ ...entry, role: 'search', allowed: true })),
      trainingBots: TRAINING_BOTS.map((entry) => ({ ...entry, role: 'training', allowed: true })),
    };
  }

  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | undefined;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colonIndex = line.indexOf(':');
    if (colonIndex === -1) continue;
    const directive = line.slice(0, colonIndex).trim().toLowerCase();
    const value = line.slice(colonIndex + 1).trim();

    if (directive === 'sitemap' && value) {
      sitemaps.push(value);
      continue;
    }
    if (directive === 'user-agent' && value) {
      if (!current || current.allows.length > 0 || current.disallows.length > 0) {
        current = { agents: [], allows: [], disallows: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      continue;
    }
    if (!current) continue;
    if (directive === 'allow' && value) current.allows.push(value);
    if (directive === 'disallow' && value) current.disallows.push(value);
  }

  const blocksAll = !isRootAllowedForAgent(groups, '*');
  const blocksRenderAssets: string[] = [];
  for (const group of groups) {
    if (!group.agents.includes('*') && !group.agents.includes('googlebot')) continue;
    for (const rule of group.disallows) {
      const lower = rule.toLowerCase();
      if (
        lower !== '/' &&
        RENDER_ASSET_PATTERNS.some((pattern) => lower.includes(pattern)) &&
        !blocksRenderAssets.includes(rule)
      ) {
        blocksRenderAssets.push(rule);
      }
    }
  }

  const searchBots: CrawlerStatus[] = SEARCH_BOTS.map((entry) => ({
    ...entry,
    role: 'search',
    allowed: isRootAllowedForAgent(groups, entry.bot.toLowerCase()),
  }));

  const trainingBots: CrawlerStatus[] = TRAINING_BOTS.map((entry) => ({
    ...entry,
    role: 'training',
    allowed: isRootAllowedForAgent(groups, entry.bot.toLowerCase()),
  }));

  return {
    present: true,
    blocksAll,
    blocksRenderAssets,
    sitemaps,
    searchBots,
    trainingBots,
  };
}

function isRootAllowedForAgent(groups: readonly RobotsGroup[], agent: string): boolean {
  const exact = groups.filter((group) => group.agents.includes(agent));
  const applicable = exact.length > 0 ? exact : groups.filter((group) => group.agents.includes('*'));
  if (applicable.length === 0) return true;

  let allowRoot = false;
  let disallowRoot = false;
  for (const group of applicable) {
    if (group.allows.some((rule) => rule === '/')) allowRoot = true;
    if (group.disallows.some((rule) => rule === '/')) disallowRoot = true;
  }
  return allowRoot || !disallowRoot;
}
