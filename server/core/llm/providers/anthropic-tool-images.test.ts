/**
 * A round of parallel tool calls where a tool returned a picture (2026-12-03, one session): the request carried
 * [tool_result, image, tool_result, image], and the Messages API refuses anything between a message's tool_result
 * blocks with a 400. A 17-minute, $25 Opus subagent and then its parent both died on "bad_request, HTTP 400" right
 * after their first round with two results and a screenshot among them. The fake vendor here holds the API's rule:
 * every tool_result first; the picture goes inside the tool_result it belongs to.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelContent, ModelEvent, ModelRequest } from '../types.ts';
import { anthropicBlocks, anthropicProvider } from './anthropic.ts';

type Block = Readonly<Record<string, unknown>>;
let server: Server;
let base = '';
let sent: { messages: { role: string; content: Block[] }[] } | null = null;

/** The API's rule for a message that answers tool calls (its documented 400 when broken). */
function refusal(body: { messages: { role: string; content: Block[] }[] }): string | null {
  for (const [index, message] of body.messages.entries()) {
    const kinds = message.content.map((block) => block['type']);
    const last = kinds.lastIndexOf('tool_result');
    if (last >= 0 && kinds.slice(0, last).some((kind) => kind !== 'tool_result'))
      return (
        `messages.${String(index)}: \`tool_use\` ids were found without \`tool_result\` blocks immediately after. ` +
        'Each `tool_use` block must have a corresponding `tool_result` block in the next message.'
      );
  }
  return null;
}

beforeAll(async () => {
  server = createServer((request, response) => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString()));
    request.on('end', () => {
      sent = JSON.parse(raw) as NonNullable<typeof sent>;
      const why = refusal(sent);
      if (why !== null) {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: why } }));
        return;
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end(`data: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const PNG = 'iVBORw0KGgo=';
const result = (id: string, content: string): ModelContent => ({
  type: 'tool_result',
  toolUseId: id,
  content,
  isError: false,
});
const image: ModelContent = { type: 'image', mimeType: 'image/png', data: PNG };

const request = (answers: readonly ModelContent[]): ModelRequest => ({
  model: 'claude-opus-5-5',
  maxOutputTokens: 100,
  signal: new AbortController().signal,
  messages: [
    { role: 'user', content: [{ type: 'text', text: 'Look at the logos.' }] },
    {
      role: 'assistant',
      content: [
        { type: 'tool_use', id: 'r', name: 'read_file', input: { path: 'README.md' } },
        { type: 'tool_use', id: 's1', name: 'screenshot_page', input: { path: 'a.svg' } },
        { type: 'tool_use', id: 's2', name: 'screenshot_page', input: { path: 'b.svg' } },
      ],
    },
    { role: 'user', content: [...answers] },
  ],
});

async function run(answers: readonly ModelContent[]): Promise<ModelEvent[]> {
  const events: ModelEvent[] = [];
  for await (const event of anthropicProvider({ id: 'anthropic', baseUrl: base, apiKey: 'sk' }).stream(
    request(answers),
  ))
    events.push(event);
  return events;
}

describe('anthropic: tool results with pictures', () => {
  it('two screenshots among three parallel results: accepted, each picture inside its own tool_result', async () => {
    // What the runtime builds for that round (../../../../packages/agent-runtime/src/loop/history.ts).
    await expect(run([result('r', '# Opus'), result('s1', '{}'), image, result('s2', '{}'), image])).resolves.toEqual(
      expect.any(Array),
    );
    const answers = sent?.messages.at(-1)?.content ?? [];
    expect(answers.map((block) => [block['type'], block['tool_use_id']])).toEqual([
      ['tool_result', 'r'],
      ['tool_result', 's1'],
      ['tool_result', 's2'],
    ]);
    expect(answers[0]?.['content']).toBe('# Opus');
    expect(answers[1]?.['content']).toEqual([
      { type: 'text', text: '{}' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } },
    ]);
  });

  it('a picture outside a tool answer (the person’s own) stays a top-level block, in order', () => {
    expect(anthropicBlocks([{ type: 'text', text: 'see' }, image]).map((block) => block['type'])).toEqual([
      'text',
      'image',
    ]);
  });
});
