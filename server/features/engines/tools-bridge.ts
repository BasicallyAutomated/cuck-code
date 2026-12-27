/**
 * This app's own tools for ONE outside-engine run (2026-11-20: a session on a Claude account): a small MCP server (streamable HTTP, JSON answers) on 127.0.0.1, private to the run like its permission
 * bridge (./permission-bridge.ts): a random port and a bearer token only that run's `--mcp-config` carries, closed when
 * the run ends. It serves exactly the tools the session's side hands it (../sessions/on-claude-code.ts names them),
 * each already bound to that session's person and project, so the token reaches nothing else of this app.
 *
 * Claude Code asks the person before an MCP tool runs (its permission prompt comes to the gate, so the session's mode
 * decides it); a tool that only reads is pre-allowed (`allowedNames`), and in `plan` mode a tool that changes things
 * is refused here as well, whatever the engine decided. A tool that GATES ITSELF (`gatesItself`: one of this app's
 * own agent tools, put through the session's own gate by ../sessions/engine-run-tools.ts) is pre-allowed too, so it is
 * never asked about twice: its own gate reads the session's mode at the call, Plan included.
 *
 * A tool's pictures (`images`: a screenshot) reach the run as MCP image content beside the text, never as base64 in
 * the text, so the model sees them.
 *
 * HOOKS (2026-11-29: room posts reach a Claude Code run between its steps, as they reach this app's agent): with
 * a `delivery`, the bridge also answers Claude Code's HTTP hooks at `/hooks` (the run's `--settings` names them,
 * ./claude-code.ts › `deliveryHooks`, the same bearer token). After each tool call (`PostToolUse`) and when a message is
 * taken (`UserPromptSubmit`), whatever arrived for the session is handed back as the hook's `additionalContext`, which
 * Claude Code adds to its context as information, never as a message of the person's: a peer's post or message is never
 * written to its stdin, where it would read as the person's own words. The text is already in its envelope (the room's
 * `<room_post>`, the log's); a failed delivery answers nothing and never blocks the run.
 *
 * Claude Code fires `PostToolUse` inside its own subagents too (the Agent tool's workers; their hook input carries
 * `agent_id`), and a subagent's hook context goes to that subagent alone. So a subagent's hook takes nothing of the
 * session's inbox (2026-12-15, Otherapp: a peer's message was taken there, shown in the chat, and never reached the
 * chat's own model): the delivery is told it is a subagent's (it only notes the step's edits) and the answer is empty.
 */
import { relative as relativePath, resolve as resolvePath } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** The server's name in the run's MCP config: Claude Code calls its tools `mcp__<name>__<tool>`. */
export const TOOLS_SERVER = 'app';

/** A picture a tool answers with: its media type and its bytes as base64. */
export interface BridgedImage {
  readonly mediaType: string;
  readonly data: string;
}

/** What one call of a bridged tool answers: its value (and its pictures), or why it did not run. */
export type BridgedAnswer =
  | { readonly ok: true; readonly value: unknown; readonly images?: readonly BridgedImage[] }
  | { readonly ok: false; readonly message: string };

/** One tool as the bridge serves it: the session's side validates the input and runs it as that session's person. */
export interface BridgedTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly readOnly: boolean;
  /**
   * The tool puts each call through the session's own gate itself (the mode, the reviewer, the person's card), so
   * Claude Code does not ask about it (it is pre-allowed) and the bridge does not refuse it in Plan (its gate does).
   */
  readonly gatesItself?: boolean;
  /**
   * Its schema is always in front of the model: Claude Code does not defer it behind its tool search (its listing's
   * `_meta["anthropic/alwaysLoad"]`, read by Claude Code 2.1.318). Only for a tool the model must reach for unasked.
   */
  readonly alwaysLoad?: boolean;
  call(input: unknown, signal: AbortSignal): Promise<BridgedAnswer>;
}

const MAX_BODY = 1024 * 1024;
/** The MCP tool listing's `_meta` key Claude Code reads to keep a tool out of its tool search (`alwaysLoad`). */
const ALWAYS_LOAD = 'anthropic/alwaysLoad';
const PROTOCOL = '2025-06-18';

/** A file a Claude Code step wrote: its absolute path, and as the run sees it (relative to its working folder). */
export interface HookEdit {
  readonly absolute: string;
  readonly shown: string;
}

/**
 * What arrived for the session since its last step, for the model (null: nothing); `after`: the tools just run;
 * `edited`: the files the step just wrote (Write, Edit, MultiEdit, NotebookEdit), noted before the delivery is read;
 * `subagent`: the step was one of Claude Code's own subagents' (see the header): note the edits, take nothing.
 */
export type HookDelivery = (
  after: readonly string[],
  edited: readonly HookEdit[],
  subagent?: boolean,
) => Promise<string | null>;

/** Claude Code's own tools that write a file, and the input field that names it. */
const WRITING_TOOLS: Readonly<Record<string, string>> = {
  Write: 'file_path',
  Edit: 'file_path',
  MultiEdit: 'file_path',
  NotebookEdit: 'notebook_path',
};

/** The file a `PostToolUse` hook's step wrote, or none. */
export function hookEdits(input: Readonly<Record<string, unknown>>): readonly HookEdit[] {
  const tool = typeof input['tool_name'] === 'string' ? input['tool_name'] : '';
  const field = WRITING_TOOLS[tool];
  const toolInput = input['tool_input'];
  if (field === undefined || typeof toolInput !== 'object' || toolInput === null) return [];
  const file = (toolInput as Readonly<Record<string, unknown>>)[field];
  if (typeof file !== 'string' || file === '') return [];
  const cwd = typeof input['cwd'] === 'string' ? input['cwd'] : '/';
  const absolute = resolvePath(cwd, file);
  const shown = relativePath(cwd, absolute);
  return [{ absolute, shown: shown === '' || shown.startsWith('..') ? absolute : shown }];
}

/** The hooks the bridge answers, and the most context one answer carries. */
export const DELIVERY_HOOKS = ['PostToolUse', 'UserPromptSubmit'] as const;
const MAX_CONTEXT_CHARS = 24_000;

/** What the engine adapter needs of a tools server: its MCP entry and the names to pre-allow. */
export interface RunToolServer {
  readonly name: string;
  readonly url: string;
  readonly token: string;
  readonly port: number;
  /** Where its hooks are answered (`delivery`), with the same token; null or absent: no hooks for the run. */
  readonly hookUrl?: string | null;
  /** `mcp__<server>__<tool>` of each tool nobody asks about here: a read, or one that gates itself (`--allowedTools`). */
  readonly allowedNames: readonly string[];
  /**
   * Only the reads of them: what an Auto run pre-allows, so Claude Code's own classifier judges every tool that changes
   * something (2026-11-28: on a Claude Code session, Auto is Claude Code's classifier, and nothing else).
   */
  readonly readOnlyNames: readonly string[];
  close(): Promise<void>;
}

export class ToolsBridge implements RunToolServer {
  readonly name = TOOLS_SERVER;
  readonly #server: Server;
  readonly #token: string;
  readonly #tools: ReadonlyMap<string, BridgedTool>;
  readonly #planOnly: () => boolean;
  readonly #delivery: HookDelivery | null;
  readonly #calls = new AbortController();
  #closed = false;

  private constructor(
    server: Server,
    token: string,
    tools: readonly BridgedTool[],
    planOnly: () => boolean,
    delivery: HookDelivery | null,
  ) {
    this.#server = server;
    this.#token = token;
    this.#tools = new Map(tools.map((tool) => [tool.name, tool]));
    this.#planOnly = planOnly;
    this.#delivery = delivery;
  }

  /**
   * Opens the server. `planOnly`: whether the session is in `plan` now (its tools that change things are refused).
   * `delivery`: what the run's hooks hand back between its steps (see the header); absent, it answers no hooks.
   */
  static async open(
    tools: readonly BridgedTool[],
    planOnly: () => boolean,
    options: { readonly delivery?: HookDelivery } = {},
  ): Promise<ToolsBridge> {
    // One tool per name: a second one would silently take the first one's place (and its gate) in the run.
    const names = new Set<string>();
    for (const tool of tools) {
      if (names.has(tool.name)) throw new Error(`a run's tools name ${tool.name} twice`);
      names.add(tool.name);
    }
    const token = randomBytes(32).toString('base64url');
    let bridge: ToolsBridge | null = null;
    const server = createServer((req, res) => {
      if (bridge === null) return void res.writeHead(503).end();
      void bridge.#handle(req, res);
    });
    bridge = new ToolsBridge(server, token, tools, planOnly, options.delivery ?? null);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        resolve();
      });
    });
    return bridge;
  }

  get port(): number {
    return (this.#server.address() as AddressInfo).port;
  }

  get url(): string {
    return `http://127.0.0.1:${String(this.port)}/mcp`;
  }

  get token(): string {
    return this.#token;
  }

  get hookUrl(): string | null {
    return this.#delivery === null ? null : `http://127.0.0.1:${String(this.port)}/hooks`;
  }

  get allowedNames(): readonly string[] {
    return [...this.#tools.values()]
      .filter((tool) => tool.readOnly || tool.gatesItself === true)
      .map((tool) => `mcp__${this.name}__${tool.name}`);
  }

  get readOnlyNames(): readonly string[] {
    return [...this.#tools.values()].filter((tool) => tool.readOnly).map((tool) => `mcp__${this.name}__${tool.name}`);
  }

  /** The tools it serves, by name (what a session's notes say it offers). */
  get toolNames(): readonly string[] {
    return [...this.#tools.keys()];
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#calls.abort();
    this.#server.closeAllConnections();
    await new Promise<void>((resolve) =>
      this.#server.close(() => {
        resolve();
      }),
    );
  }

  #authorised(req: IncomingMessage): boolean {
    const expected = Buffer.from(`Bearer ${this.#token}`);
    const given = Buffer.from(req.headers.authorization ?? '');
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
    if (req.url === '/hooks') {
      const answer = await this.#hook(body);
      return void res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer));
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

  /** One hook of the run (see the header): its `additionalContext`, or nothing. Never an error that blocks it. */
  async #hook(body: string): Promise<Record<string, unknown>> {
    if (this.#delivery === null || this.#closed) return {};
    let input: Record<string, unknown>;
    try {
      const parsed = JSON.parse(body) as unknown;
      if (typeof parsed !== 'object' || parsed === null) return {};
      input = parsed as Record<string, unknown>;
    } catch {
      return {};
    }
    const event = input['hook_event_name'];
    if (event !== 'PostToolUse' && event !== 'UserPromptSubmit') return {};
    const tool = typeof input['tool_name'] === 'string' ? input['tool_name'] : null;
    // This app's own tools by their own names (`mcp__app__send_message` is `send_message`: talk, not progress).
    const prefix = `mcp__${this.name}__`;
    const after =
      event === 'PostToolUse' && tool !== null ? [tool.startsWith(prefix) ? tool.slice(prefix.length) : tool] : [];
    const edited = event === 'PostToolUse' ? hookEdits(input) : [];
    // A subagent's hook (`agent_id`; absent on the main thread, even in an `--agent` session): its context would
    // reach that subagent only, so the session's inbox waits for the main thread's next hook.
    const subagent = typeof input['agent_id'] === 'string' && input['agent_id'] !== '';
    const text = await this.#delivery(after, edited, subagent).catch(() => null);
    if (subagent || text === null || text.trim() === '') return {};
    return { hookSpecificOutput: { hookEventName: event, additionalContext: text.slice(0, MAX_CONTEXT_CHARS) } };
  }

  async #dispatch(method: string, params: unknown): Promise<unknown> {
    switch (method) {
      case 'initialize':
        return {
          protocolVersion: PROTOCOL,
          capabilities: { tools: {} },
          serverInfo: { name: this.name, version: '1.0.0' },
        };
      case 'ping':
        return {};
      case 'tools/list':
        return {
          tools: [...this.#tools.values()].map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
            annotations: { readOnlyHint: tool.readOnly },
            ...(tool.alwaysLoad === true ? { _meta: { [ALWAYS_LOAD]: true } } : {}),
          })),
        };
      case 'tools/call':
        return this.#call(params);
      default:
        return null;
    }
  }

  async #call(params: unknown): Promise<unknown> {
    const p = (typeof params === 'object' && params !== null ? params : {}) as Record<string, unknown>;
    const tool = typeof p['name'] === 'string' ? this.#tools.get(p['name']) : undefined;
    const failed = (text: string) => ({ content: [{ type: 'text', text }], isError: true });
    if (tool === undefined || this.#closed) return failed('No such tool.');
    if (!tool.readOnly && tool.gatesItself !== true && this.#planOnly())
      return failed('This session is in Plan mode: it may only read. Ask the person to change the mode first.');
    try {
      const answer = await tool.call(p['arguments'] ?? {}, this.#calls.signal);
      if (!answer.ok) return failed(answer.message);
      const images = (answer.images ?? []).map((image) => ({
        type: 'image',
        data: image.data,
        mimeType: image.mediaType,
      }));
      return { content: [{ type: 'text', text: JSON.stringify(answer.value) }, ...images] };
    } catch (error) {
      return failed(error instanceof Error ? error.message : 'The tool failed.');
    }
  }
}
