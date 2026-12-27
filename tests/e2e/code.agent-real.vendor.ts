/**
 * The stand-in vendor for the agent against the REAL server (./code.agent-real.spec.ts, A2.3) and the engine-service
 * proof (server/features/engine/verify-engine-service.test.ts, A2.2): an OpenAI-compatible chat-completions server
 * on loopback, streaming (SSE) like the real thing, so the request goes through the server's own provider, billing
 * and ledger with a real key in a real header. Only the model is scripted.
 *
 *   const vendor = await startStandInVendor((turn) => turn.results === 0 ? { calls: [...] } : { text: 'done' });
 *   // an AI account: vendor 'openai-compatible', baseUrl vendor.baseUrl, the key the vendor checks
 *
 * The script reads the turn so far: the last person message (`prompt`), the tool results since it (`results`, their
 * text in `resultTexts`) and the tools offered. A reply is tool calls, text, or a failure (an HTTP status).
 * `holdWhen` delays the answer to a request it returns a promise for until that settles (a proof kills something
 * meanwhile). `down()` stops
 * answering at all (the connection is refused: the vendor is down), `up()` starts again on the same port.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface VendorTurn {
  readonly prompt: string;
  /** The system messages' text (the turn's instructions, memory block and recalled notes). */
  readonly system: string;
  readonly results: number;
  readonly resultTexts: readonly string[];
  /** Every message of the request in order (role and text): a script that must see past the last person message. */
  readonly messages: readonly { readonly role: string; readonly text: string }[];
  readonly tools: readonly string[];
  readonly authorization: string | undefined;
}

export type VendorReply =
  | { readonly calls: readonly { readonly name: string; readonly args: Readonly<Record<string, unknown>> }[] }
  | { readonly text: string }
  | { readonly status: number; readonly message: string };

export interface VendorRequest extends VendorTurn {
  readonly at: number;
}

export interface StandInVendor {
  /** `http://127.0.0.1:<port>/v1`: the account's API base. */
  readonly baseUrl: string;
  readonly requests: VendorRequest[];
  /** Holds the answer to each request `when` returns a promise for, until it settles (null: answer at once). */
  holdWhen(when: ((turn: VendorTurn) => Promise<void> | null) | null): void;
  down(): Promise<void>;
  up(): Promise<void>;
  close(): Promise<void>;
}

interface WireMessage {
  readonly role: string;
  readonly content?: string | null | readonly { readonly type: string; readonly text?: string }[];
  readonly tool_call_id?: string;
}

const textOf = (content: WireMessage['content']): string =>
  typeof content === 'string'
    ? content
    : content === null || content === undefined
      ? ''
      : content.flatMap((part) => (typeof part.text === 'string' ? [part.text] : [])).join('\n');

function turnOf(
  body: { messages?: readonly WireMessage[]; tools?: readonly { function?: { name?: string } }[] },
  authorization: string | undefined,
): VendorTurn {
  const messages = body.messages ?? [];
  let last = -1;
  messages.forEach((message, index) => {
    if (message.role === 'user') last = index;
  });
  const after = messages.slice(last + 1).filter((message) => message.role === 'tool');
  return {
    prompt: last < 0 ? '' : textOf(messages[last]?.content),
    system: messages
      .filter((message) => message.role === 'system' || message.role === 'developer')
      .map((message) => textOf(message.content))
      .join('\n'),
    results: after.length,
    resultTexts: after.map((message) => textOf(message.content)),
    messages: messages.map((message) => ({ role: message.role, text: textOf(message.content) })),
    tools: (body.tools ?? []).flatMap((tool) => (typeof tool.function?.name === 'string' ? [tool.function.name] : [])),
    authorization,
  };
}

function answer(response: ServerResponse, reply: VendorReply): void {
  if ('status' in reply) {
    response.writeHead(reply.status, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { message: reply.message } }));
    return;
  }
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const send = (chunk: unknown): void => {
    response.write(`data: ${JSON.stringify(chunk)}\n\n`);
  };
  if ('text' in reply) {
    send({ choices: [{ index: 0, delta: { content: reply.text } }] });
    send({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
  } else {
    reply.calls.forEach((call, index) => {
      send({
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [
                {
                  index,
                  id: `call_${String(Date.now())}_${String(index)}`,
                  type: 'function',
                  function: { name: call.name, arguments: JSON.stringify(call.args) },
                },
              ],
            },
          },
        ],
      });
    });
    send({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
  }
  send({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 5 } });
  response.write('data: [DONE]\n\n');
  response.end();
}

export async function startStandInVendor(script: (turn: VendorTurn) => VendorReply): Promise<StandInVendor> {
  const requests: VendorRequest[] = [];
  let holding: ((turn: VendorTurn) => Promise<void> | null) | null = null;
  const handle = (request: IncomingMessage, response: ServerResponse): void => {
    let raw = '';
    request.on('data', (chunk: Buffer) => (raw += chunk.toString('utf8')));
    request.on('end', () => {
      // The engine asks a vendor for its model list at start (server/core/llm/live-catalogue.ts): this stand-in has
      // none (the shipped catalogue stays), and a listing is not a turn.
      if (request.method === 'GET') {
        response.writeHead(404, { 'content-type': 'application/json' });
        response.end('{}');
        return;
      }
      const turn = turnOf(
        JSON.parse(raw === '' ? '{}' : raw) as Parameters<typeof turnOf>[0],
        request.headers.authorization,
      );
      requests.push({ ...turn, at: Date.now() });
      const reply = script(turn);
      const held = holding?.(turn) ?? null;
      if (held === null) answer(response, reply);
      else
        void held.then(
          () => {
            answer(response, reply);
          },
          () => {
            response.destroy();
          },
        );
    });
  };
  let server: Server = createServer(handle);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const stop = (): Promise<void> =>
    new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => {
        resolve();
      });
    });
  return {
    baseUrl: `http://127.0.0.1:${String(port)}/v1`,
    requests,
    holdWhen(when) {
      holding = when;
    },
    down: stop,
    async up() {
      server = createServer(handle);
      await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
    },
    close: () => (server.listening ? stop() : Promise.resolve()),
  };
}
