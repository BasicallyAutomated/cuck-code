/**
 * A stand-in for OpenAI's Responses API (`POST /v1/responses`, server-sent events), on 127.0.0.1: what the REAL
 * `codex` binary talks to in verify-codex-real.test.ts, through the model provider an OpenAI key account's run defines
 * (its `base_url`), so the real app-server can be driven end to end with no account. A request's last user words
 * choose the answer:
 *
 *   (anything)   `echo: <words>` as two text deltas
 *   RUN          a shell call (`exec_command`: `echo hi > made.txt`), then, given its output, `echo: tool done`
 *   MCP <tool>   a call of the offered tool whose name holds `<tool>` (an MCP server's, under its namespace)
 *   LIMIT        429 `usage_limit_reached`, as OpenAI answers a plan that is out of usage
 *
 * Every answer reports usage (100 input, 40 of them cached, 7 output). The requests are kept, for a test to read.
 */
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

type Json = Record<string, unknown>;
const str = (value: unknown): string => (typeof value === 'string' ? value : '');

export interface FakeResponses {
  readonly baseUrl: string;
  readonly requests: readonly Json[];
  close(): Promise<void>;
}

const sse = (res: ServerResponse, type: string, body: Json): void => {
  res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...body })}\n\n`);
};

const USAGE = {
  input_tokens: 100,
  input_tokens_details: { cached_tokens: 40 },
  output_tokens: 7,
  output_tokens_details: { reasoning_tokens: 2 },
  total_tokens: 107,
};

export async function fakeResponses(): Promise<FakeResponses> {
  const requests: Json[] = [];
  let n = 0;
  const server: Server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (body += chunk));
    req.on('end', () => {
      if (req.method !== 'POST' || req.url?.endsWith('/responses') !== true) {
        res.writeHead(404).end('{}');
        return;
      }
      const parsed = JSON.parse(body) as Json;
      requests.push(parsed);
      n += 1;
      const input = Array.isArray(parsed['input']) ? (parsed['input'] as Json[]) : [];
      const last = input.at(-1) ?? {};
      const words =
        input
          .filter((item) => item['type'] === 'message' && item['role'] === 'user')
          .map((item) => JSON.stringify(item['content'] ?? ''))
          .at(-1) ?? '';
      if (words.includes('LIMIT')) {
        res.writeHead(429, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              type: 'usage_limit_reached',
              message: 'The usage limit has been reached',
              resets_at: Math.floor(Date.now() / 1000) + 3_600,
            },
          }),
        );
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const id = `resp_${String(n)}`;
      sse(res, 'response.created', { response: { id } });
      const wanted = /MCP (\w+)/.exec(words)?.[1];
      const tools = (Array.isArray(parsed['tools']) ? (parsed['tools'] as Json[]) : []).flatMap((tool) =>
        tool['type'] === 'namespace' && Array.isArray(tool['tools'])
          ? (tool['tools'] as Json[]).map((inner) => ({ ...inner, namespace: tool['name'] }))
          : [tool],
      );
      const mcp = wanted === undefined ? undefined : tools.find((tool) => str(tool['name']).includes(wanted));
      if (mcp !== undefined && last['type'] !== 'function_call_output') {
        const item = {
          type: 'function_call',
          id: `fc_${String(n)}`,
          call_id: `call_${String(n)}`,
          name: mcp['name'],
          ...(mcp['namespace'] === undefined ? {} : { namespace: mcp['namespace'] }),
          arguments: JSON.stringify({ note: 'hi' }),
          status: 'completed',
        };
        sse(res, 'response.output_item.added', { output_index: 0, item: { ...item, arguments: '' } });
        sse(res, 'response.output_item.done', { output_index: 0, item });
      } else if (words.includes('RUN') && last['type'] !== 'function_call_output') {
        const item = {
          type: 'function_call',
          id: `fc_${String(n)}`,
          call_id: `call_${String(n)}`,
          name: 'exec_command',
          arguments: JSON.stringify({ cmd: 'echo hi > made.txt', yield_time_ms: 1000 }),
          status: 'completed',
        };
        sse(res, 'response.output_item.added', { output_index: 0, item: { ...item, arguments: '' } });
        sse(res, 'response.output_item.done', { output_index: 0, item });
      } else {
        const said =
          last['type'] === 'function_call_output'
            ? 'echo: tool done'
            : `echo: ${str((last['content'] as Json[] | undefined)?.[0]?.['text'])}`;
        const msg = `msg_${String(n)}`;
        sse(res, 'response.output_item.added', {
          output_index: 0,
          item: { type: 'message', id: msg, role: 'assistant', status: 'in_progress', content: [] },
        });
        sse(res, 'response.content_part.added', {
          item_id: msg,
          output_index: 0,
          content_index: 0,
          part: { type: 'output_text', text: '', annotations: [] },
        });
        for (const delta of [said.slice(0, 4), said.slice(4)])
          sse(res, 'response.output_text.delta', { item_id: msg, output_index: 0, content_index: 0, delta });
        sse(res, 'response.output_item.done', {
          output_index: 0,
          item: {
            type: 'message',
            id: msg,
            role: 'assistant',
            status: 'completed',
            content: [{ type: 'output_text', text: said, annotations: [] }],
          },
        });
      }
      sse(res, 'response.completed', { response: { id, usage: USAGE } });
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${String(port)}/v1`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}
