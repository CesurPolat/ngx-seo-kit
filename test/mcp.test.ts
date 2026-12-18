import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { confinePath, handleMcpRequest } from '../src/index.js';

const execFileAsync = promisify(execFile);

test('confinePath allows workspace children and blocks path traversal', () => {
  const root = join(tmpdir(), 'ngx-seo-kit-workspace');
  assert.equal(confinePath(root, 'docs/index.html'), join(root, 'docs', 'index.html'));
  assert.throws(() => confinePath(root, '../secrets.txt'), /escapes the workspace root/);
});

test('handleMcpRequest serves initialize, tools/list, resources/list, and resources/read', async () => {
  const init = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2024-11-05' },
  });
  assert.ok(init && 'result' in init);
  assert.equal((init.result as { serverInfo: { name: string } }).serverInfo.name, 'ngx-seo-kit');

  const tools = await handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.ok(tools && 'result' in tools);
  const toolNames = (tools.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
  assert.ok(toolNames.includes('run_seo_audit'));
  assert.ok(toolNames.includes('run_seo_check'));
  assert.ok(toolNames.includes('get_project_status'));
  assert.ok(toolNames.includes('generate_seo_files'));

  const rules = await handleMcpRequest({
    jsonrpc: '2.0',
    id: 3,
    method: 'resources/read',
    params: { uri: 'ngx-seo-kit://rules' },
  });
  assert.ok(rules && 'result' in rules);
  const text = (rules.result as { contents: Array<{ text: string }> }).contents[0]?.text ?? '';
  assert.match(text, /criticalFindingMaxScore/);
});

test('CLI mcp stdio server handles real JSON-RPC handshake and run_seo_audit cleanly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ngx-seo-mcp-stdio-'));
  try {
    await writeFile(
      join(dir, 'index.html'),
      '<!doctype html><html lang="en"><head><title>MCP Test</title></head><body><h1>MCP Test</h1></body></html>',
    );
    const cliPath = new URL('../src/cli.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

    const child = spawn(process.execPath, [cliPath, 'mcp', '--dir', dir], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const stdoutChunks: string[] = [];
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => stdoutChunks.push(chunk));

    const requests = [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'run_seo_audit', arguments: { dir: '.' } },
      }),
    ];

    child.stdin.write(`${requests.join('\n')}\n`);
    child.stdin.end();

    const exitCode = await new Promise<number | null>((resolveExit) => {
      child.on('close', (code) => resolveExit(code));
    });

    assert.equal(exitCode, 0);
    const lines = stdoutChunks.join('').trim().split(/\r?\n/).filter(Boolean);
    assert.equal(lines.length, 3);

    const parsed = lines.map((line) => JSON.parse(line) as { id: number; result?: Record<string, unknown> });
    assert.equal(parsed[0]?.id, 1);
    assert.equal(parsed[1]?.id, 2);
    assert.equal(parsed[2]?.id, 3);
    const auditStructured = parsed[2]?.result?.structuredContent as { mode: string; score: number } | undefined;
    assert.equal(auditStructured?.mode, 'build');
    assert.equal(typeof auditStructured?.score, 'number');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('CLI skill command installs SKILL.md and outputs MCP client configs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ngx-seo-skill-install-'));
  try {
    const cliPath = new URL('../src/cli.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
    const { stdout } = await execFileAsync(process.execPath, [cliPath, 'skill', '--json'], {
      cwd: dir,
    });
    const parsed = JSON.parse(stdout) as {
      skillPath: string;
      mcpConfigJson: string;
      codexConfigToml: string;
    };
    const installed = await readFile(parsed.skillPath, 'utf8');
    assert.match(installed, /name: ngx-seo-kit/);
    assert.match(parsed.mcpConfigJson, /"ngx-seo-kit"/);
    assert.match(parsed.codexConfigToml, /\[mcp_servers\.ngx-seo-kit\]/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
