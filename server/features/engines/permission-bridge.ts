/**
 * Claude Code's permission-prompt hook, pointed at us (design § Claude Code and this app talking to each other, 2):
 * `claude -p --permission-prompt-tool mcp__gate__approve` asks that MCP tool before any action its own mode would ask
 * a person about. This file is that tool: a one-tool MCP server (streamable HTTP, JSON answers) on 127.0.0.1, private
 * to ONE run (a random port and a bearer token only that run's config carries). Each call becomes a `permission`
 * event and waits for the person's answer, so the prompt lands in the same cards and inbox as the runtime's own.
 *
 * The answer is the hook's documented reply (code.claude.com/docs/en/errors › the prompt tool's result; the SDK's
 * `PermissionResult`): `{"behavior":"allow","updatedInput":…}`, plus `"updatedPermissions":[{"type":"setMode",
 * "mode":…,"destination":"session"}]` when the allow also sets Claude Code's mode (an approved plan, ./claude-code.ts),
 * or `{"behavior":"deny","message":…}`. A run that ends, or a bridge that closes, denies whatever is still waiting.
 */
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export const GATE_SERVER = 'gate';
export const GATE_TOOL = 'approve';
/** The name Claude Code's `--permission-prompt-tool` takes. */
export const GATE_TOOL_NAME = `mcp__${GATE_SERVER}__${GATE_TOOL}`;

export interface GateAsk {
  readonly requestId: string;
  readonly tool: string;
  readonly input: unknown;
}

/** `mode`: the allow also sets Claude Code's permission mode for the rest of its session (its own mode name). */
export type GateAnswer =
  { readonly allow: true; readonly mode?: string } | { readonly allow: false; readonly message: string };

const MAX_BODY = 1024 * 1024;
const PROTOCOL = '2025-06-18';

export class PermissionBridge {
  readonly #server: Server;
  readonly #token: string;
  readonly #ask: (ask: GateAsk) => Promise<GateAnswer>;
  readonly #waiting = new Set<(answer: GateAnswer) => void>();
  #closed = false;

  private constructor(server: Server, token: string, ask: (ask: GateAsk) => Promise<GateAnswer>) {
    this.#server = server;
    this.#token = token;
    this.#ask = ask;
  }

  static async open(ask: (ask: GateAsk) => Promise<GateAnswer>): Promise<PermissionBridge> {
    const token = randomBytes(32).toString('base64url');
    let bridge: PermissionBridge | null = null;
    const server = createServer((req, res) => {
      if (bridge === null) return void res.writeHead(503).end();
      void bridge.#handle(req, res);
    });
    bridge = new PermissionBridge(server, token, ask);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });
    return bridge;
  }

  /** Its port on 127.0.0.1 (a sandboxed run reaches this one port of the machine, ../sandboxes/local-stream.ts). */
  get port(): number {
    return (this.#server.address() as AddressInfo).port;
  }

  get url(): string {
    const address = this.#server.address() as AddressInfo;
    return `http://127.0.0.1:${String(address.port)}/mcp`;
  }

  /** The `--mcp-config` value for the run (it carries the run's token; it is passed as a file, never logged). */
  mcpConfig(): string {
    return JSON.stringify({
      mcpServers: {
        [GATE_SERVER]: { type: 'http', url: this.url, headers: { Authorization: `Bearer ${this.#token}` } },
      },
    });
  }

  get token(): string {
    return this.#token;
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    for (const resolve of this.#waiting)
      resolve({
        allow: false,
        message: 'The run ended before the person answered; it was not approved and did not run. (awaiting_approval)',
      });
    this.#waiting.clear();
    this.#server.closeAllConnections();
    await new Promise<void>((resolve) =>
      this.#server.close(() => {
        resolve();
      }),
    );
  }

  #authorised(req: IncomingMessage): boolean {
    const header = req.headers.authorization ?? '';
    const expected = Buffer.from(`Bearer ${this.#token}`);
    const given = Buffer.from(header);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.#authorised(req)) return void res.writeHead(401).end();
    if (req.method !== 'POST') return void res.writeHead(405, { Allow: 'POST' }).end();
    let body = '';
    for await (const chunk of req as AsyncIterable<Buffer>) {
      body += chunk.toString('utf8');
      if (body.length > MAX_BODY) return void res.writeHead(413).end();
    }
    let message: { id?: string | number; method?: string; params?: unknown };
    try {
      message = JSON.parse(body) as typeof message;
    } catch {
      return void res.writeHead(400).end();
    }
    if (message.id === undefined) return void res.writeHead(202).end(); // a notification
    const result = await this.#dispatch(message.method ?? '', message.params);
    const reply =
      result === null
        ? { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'method not found' } }
        : { jsonrpc: '2.0', id: message.id, result };
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(reply));
  }

  async #dispatch(method: string, params: unknown): Promise<unknown> {
    switch (method) {
      case 'initialize':
        return {
          protocolVersion: PROTOCOL,
          capabilities: { tools: {} },
          serverInfo: { name: GATE_SERVER, version: '1.0.0' },
        };
      case 'ping':
        return {};
      case 'tools/list':
        return {
          tools: [
            {
              name: GATE_TOOL,
              description: 'Asks the person whether the engine may take this action.',
              inputSchema: {
                type: 'object',
                properties: {
                  tool_name: { type: 'string' },
                  input: { type: 'object' },
                  tool_use_id: { type: 'string' },
                },
                required: ['tool_name', 'input'],
              },
            },
          ],
        };
      case 'tools/call':
        return this.#call(params);
      default:
        return null;
    }
  }

  async #call(params: unknown): Promise<unknown> {
    const p = (typeof params === 'object' && params !== null ? params : {}) as Record<string, unknown>;
    const args = (typeof p['arguments'] === 'object' && p['arguments'] !== null ? p['arguments'] : {}) as Record<
      string,
      unknown
    >;
    const tool = typeof args['tool_name'] === 'string' ? args['tool_name'] : '';
    const input = args['input'] ?? {};
    const answer =
      p['name'] !== GATE_TOOL || tool === '' || this.#closed
        ? ({ allow: false, message: 'Not a permission request.' } as const)
        : await this.#wait({ requestId: randomUUID(), tool, input });
    const reply = !answer.allow
      ? { behavior: 'deny', message: answer.message }
      : answer.mode === undefined
        ? { behavior: 'allow', updatedInput: input }
        : {
            behavior: 'allow',
            updatedInput: input,
            updatedPermissions: [{ type: 'setMode', mode: answer.mode, destination: 'session' }],
          };
    return { content: [{ type: 'text', text: JSON.stringify(reply) }] };
  }

  #wait(ask: GateAsk): Promise<GateAnswer> {
    return new Promise((resolve) => {
      const settle = (answer: GateAnswer): void => {
        if (!this.#waiting.delete(settle)) return;
        resolve(answer);
      };
      this.#waiting.add(settle);
      this.#ask(ask).then(settle, () => {
        settle({
          allow: false,
          message: 'The person could not be asked; it did not run and is not hung. (awaiting_approval)',
        });
      });
    });
  }
}
