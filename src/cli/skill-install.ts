import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface InstallSkillOptions {
  cwd?: string;
  targetDir?: string;
  preserveExisting?: boolean;
}

export interface InstallSkillResult {
  skillPath: string;
  mcpConfigJson: string;
  codexConfigToml: string;
}

export async function installAgentSkill(
  options: InstallSkillOptions = {},
): Promise<InstallSkillResult> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const targetDir = options.targetDir
    ? resolve(cwd, options.targetDir)
    : join(cwd, '.agents', 'skills', 'ngx-seo-kit');
  const skillPath = join(targetDir, 'SKILL.md');

  const sourcePath = resolvePackageSkillPath();
  const content = await readFile(sourcePath, 'utf8');
  await mkdir(dirname(skillPath), { recursive: true });
  try {
    await writeFile(skillPath, content, { flag: options.preserveExisting ? 'wx' : 'w' });
  } catch (error) {
    if (!options.preserveExisting || (error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }

  const mcpConfigJson = JSON.stringify(
    {
      mcpServers: {
        'ngx-seo-kit': {
          command: 'npx',
          args: ['-y', 'ngx-seo-kit', 'mcp'],
        },
      },
    },
    null,
    2,
  );

  const codexConfigToml = [
    '[mcp_servers.ngx-seo-kit]',
    'command = "npx"',
    'args = ["-y", "ngx-seo-kit", "mcp"]',
  ].join('\n');

  return { skillPath, mcpConfigJson, codexConfigToml };
}

function resolvePackageSkillPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // Works from both dist/src/cli/ and dist/cjs/cli/
  return resolve(here, '..', '..', '..', 'skills', 'ngx-seo-kit', 'SKILL.md');
}
