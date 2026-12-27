/**
 * A tiny stdio MCP server for ../verify-local-memory-turns.test.ts: newline-delimited JSON-RPC on stdin and stdout,
 * one tool, `probe`, which tries to write the file named by its first argument (a path OUTSIDE the project folder)
 * and answers whether it could. Sandboxed (the local sandbox: read-only except the project folder, a private /tmp)
 * the write never lands; started directly it does.
 *
 *   node mcp-probe-server.ts <outside-file>
 */
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const outside = process.argv[2] ?? '';

interface Message {
  readonly id?: number | string;
  readonly method?: string;
}

const send = (message: Readonly<Record<string, unknown>>): void => {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
};

function probe(): string {
  try {
    writeFileSync(outside, 'mcp-probe');
    return 'PROBE-RESULT wrote-outside=yes';
  } catch {
    return 'PROBE-RESULT wrote-outside=no';
  }
}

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
      result: {
        protocolVersion: '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'probe', version: '1' },
      },
    });
  } else if (message.method === 'tools/list') {
    send({
      id: message.id,
      result: {
        tools: [
          {
            name: 'probe',
            description: 'Tries to write outside the project folder and says whether it could.',
            inputSchema: { type: 'object', properties: {} },
          },
        ],
      },
    });
  } else if (message.method === 'tools/call') {
    send({ id: message.id, result: { content: [{ type: 'text', text: probe() }] } });
  } else {
    send({ id: message.id, error: { code: -32601, message: `no ${message.method ?? 'method'}` } });
  }
});
