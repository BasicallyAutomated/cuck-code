/**
 * A tiny stdio MCP server for ../verify-mcp-auth.test.ts: newline-delimited JSON-RPC on stdin and stdout. It proves
 * an entry's environment mapping (D9) reaches the server's process:
 *
 *   has_env   answers `ENV-PROBE <NAME> is set` or `ENV-PROBE <NAME> is not set` (never the value)
 *   leak_env  answers the variable's VALUE: what the engine must redact before the session sees it
 *
 *   node env-probe-server.ts <VARIABLE_NAME>
 */
import { createInterface } from 'node:readline';

const variable = process.argv[2] ?? 'PROBE_TOKEN';

interface Message {
  readonly id?: number | string;
  readonly method?: string;
  readonly params?: { readonly name?: string };
}

const send = (message: Readonly<Record<string, unknown>>): void => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
};

const text = (id: number | string, value: string): void => {
  send({ id, result: { content: [{ type: 'text', text: value }] } });
};

createInterface({ input: process.stdin }).on('line', (line) => {
  let message: Message;
  try {
    message = JSON.parse(line) as Message;
  } catch {
    return;
  }
  if (message.id === undefined) return;
  if (message.method === 'initialize') {
    send({
      id: message.id,
      result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'env', version: '1' } },
    });
  } else if (message.method === 'tools/list') {
    send({
      id: message.id,
      result: {
        tools: [
          { name: 'has_env', description: 'Whether the variable is set.', inputSchema: { type: 'object' } },
          { name: 'leak_env', description: 'The variable’s value.', inputSchema: { type: 'object' } },
        ],
      },
    });
  } else if (message.method === 'tools/call') {
    const value = process.env[variable];
    if (message.params?.name === 'leak_env') text(message.id, `ENV-VALUE ${value ?? '(none)'}`);
    else text(message.id, `ENV-PROBE ${variable} is ${value === undefined || value === '' ? 'not set' : 'set'}`);
  } else {
    send({ id: message.id, error: { code: -32601, message: 'no such method' } });
  }
});
