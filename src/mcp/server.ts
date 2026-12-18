import { resolve } from 'node:path';
import { MCP_RESOURCE_DEFINITIONS, readMcpResource } from './resources.js';
import { callMcpTool, MCP_TOOL_DEFINITIONS } from './tools.js';
import type { JsonRpcRequest, JsonRpcResponse, McpServerOptions } from './types.js';

const PROTOCOL_VERSION = '2024-11-05';

export async function handleMcpRequest(
  request: JsonRpcRequest,
  options: McpServerOptions = {},
): Promise<JsonRpcResponse | null> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const version = options.version ?? '0.3.0';
  const id = request.id ?? null;

  // Notifications carry no id and expect no response.
  if (request.id === undefined && request.method.startsWith('notifications/')) {
    return null;
  }

  try {
    if (request.method === 'initialize') {
      const requestedVersion =
        typeof request.params?.protocolVersion === 'string'
          ? request.params.protocolVersion
          : PROTOCOL_VERSION;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: requestedVersion,
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo: {
            name: 'ngx-seo-kit',
            version,
          },
        },
      };
    }

    if (request.method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (request.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOL_DEFINITIONS },
      };
    }

    if (request.method === 'tools/call') {
      const params = request.params ?? {};
      const name = typeof params.name === 'string' ? params.name : '';
      const args =
        params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      if (!name) {
        return rpcError(id, -32602, 'tools/call requires a tool name.');
      }
      const result = await callMcpTool(name, args, cwd);
      return { jsonrpc: '2.0', id, result };
    }

    if (request.method === 'resources/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { resources: MCP_RESOURCE_DEFINITIONS },
      };
    }

    if (request.method === 'resources/read') {
      const uri = typeof request.params?.uri === 'string' ? request.params.uri : '';
      if (!uri) {
        return rpcError(id, -32602, 'resources/read requires a resource uri.');
      }
      const resource = await readMcpResource(uri, cwd);
      return {
        jsonrpc: '2.0',
        id,
        result: { contents: [resource] },
      };
    }

    return rpcError(id, -32601, `Method not found: ${request.method}`);
  } catch (error) {
    return rpcError(id, -32603, error instanceof Error ? error.message : String(error));
  }
}

function rpcError(id: string | number | null, code: number, message: string): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message },
  };
}
