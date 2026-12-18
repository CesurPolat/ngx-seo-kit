import { createInterface } from 'node:readline';
import process from 'node:process';
import { handleMcpRequest } from './server.js';
import type { JsonRpcRequest, McpServerOptions } from './types.js';

/**
 * Starts the ngx-seo-kit MCP server over newline-delimited JSON-RPC 2.0 stdio.
 * Redirects console.log to stderr so stray logs never corrupt stdout framing.
 */
export async function startMcpStdioServer(options: McpServerOptions = {}): Promise<void> {
  const originalLog = console.log;
  console.log = (...args: unknown[]) => {
    console.error(...args);
  };

  const writeMessage = (payload: unknown): void => {
    process.stdout.write(`${JSON.stringify(payload)}\n`);
  };

  const rl = createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  let queue = Promise.resolve();

  rl.on('line', (rawLine) => {
    const line = rawLine.trim();
    if (!line) return;

    queue = queue.then(async () => {
      let request: JsonRpcRequest;
      try {
        request = JSON.parse(line) as JsonRpcRequest;
      } catch (error) {
        writeMessage({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32700,
            message: `Parse error: ${error instanceof Error ? error.message : String(error)}`,
          },
        });
        return;
      }

      const response = await handleMcpRequest(request, options);
      if (response) {
        writeMessage(response);
      }
    });
  });

  await new Promise<void>((resolvePromise) => {
    rl.on('close', () => {
      queue.finally(() => {
        console.log = originalLog;
        resolvePromise();
      });
    });
  });
}
