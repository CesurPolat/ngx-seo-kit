import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileExists, findConfig, loadConfig } from './config.js';
import type { CliOptions } from './options.js';
import type { NgxSeoConfig } from '../types.js';

async function text(path: string) {
  return readFile(path, 'utf8').catch(() => '');
}

async function hasMcp(root: string, home: string) {
  for (const file of [resolve(root,'.mcp.json'), resolve(root,'.cursor/mcp.json'),
    resolve(root,'.vscode/mcp.json'), resolve(root,'mcp_config.json'),
    resolve(home,'.cursor/mcp.json'), resolve(home,'.gemini/antigravity/mcp_config.json')]) {
    try {
      const data = JSON.parse(await text(file));
      const entry = (data.mcpServers ?? data.servers)?.['ngx-seo-kit'];
      if (entry && !entry.disabled && entry.enabled !== false && (entry.command || entry.url)) return true;
    } catch { /* Optional client config. */ }
  }
  for (const dir of [root, home]) {
    const toml = await text(resolve(dir,'.codex/config.toml'));
    const block = toml.split(/^\s*\[/m).find(s => /^mcp_servers\.(?:ngx-seo-kit|"ngx-seo-kit"|'ngx-seo-kit')\]/.test(s));
    if (block && /^\s*(command|url)\s*=/m.test(block) && !/^\s*enabled\s*=\s*false/m.test(block)) return true;
  }
  return false;
}

export async function menuState(options: CliOptions, path?: string, root = process.cwd(), home = homedir()) {
  const configPath = path ?? await findConfig(root);
  const configured = Boolean(configPath && await fileExists(configPath));
  let config: NgxSeoConfig | undefined;
  if (configPath && configured) {
    try { config = await loadConfig(configPath) as NgxSeoConfig; } catch { /* Allow setup and diagnostics. */ }
  }
  const html = await text(resolve(root,options.index ?? 'src/index.html'));
  const skill = await fileExists(resolve(root,options.dir ?? '.agents/skills/ngx-seo-kit','SKILL.md'));
  const mcp = await hasMcp(root,home);
  const output = options.output ?? config?.sitemap?.output;
  const generated = await fileExists(resolve(root,typeof output === 'string' ? output : 'public/sitemap.xml'));
  return {
    configured, config, skill, mcp,
    tagId: html.match(/googletagmanager\.com\/gtag\/js\?id=(G-[A-Z0-9]+)/i)?.[1],
    generate: generated ? 'Regenerate SEO files' : 'Generate SEO files',
    analytics: /ngx-seo-kit:google-tag:start|googletagmanager\.com\/gtag\/js/i.test(html)
      ? 'Manage Google Analytics' : 'Set up Google Analytics',
    metadata: config?.metadata || /ngx-seo-kit:social-metadata:start|property=["']og:title/i.test(html)
      ? 'Edit Open Graph & Schema' : 'Set up Open Graph & Schema',
    agent: skill ? (mcp ? undefined : 'Show MCP configuration') :
      (mcp ? 'Install AI Agent Skill' : 'Install AI Agent Skill & MCP Config'),
  };
}

export type MenuState = Awaited<ReturnType<typeof menuState>>;
