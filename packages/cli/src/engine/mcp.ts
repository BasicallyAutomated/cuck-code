/**
 * `cuck mcp` (L.10): an MCP server on stdio for outside MCP clients (Claude Code, editors) and Claude Code's hook,
 * that is only a bridge. Every message read on stdin (one JSON-RPC message per line, the MCP stdio transport) is sent
 * to the app folder's engine over Streamable HTTP (`POST /mcp` with the launch token), and every message the engine
 * answers (a JSON body, or the events of an event stream: an elicitation, then the result) is written on stdout, one
 * per line. The engine is the one of this machine's app folder: attached to when it runs, started here when none does
 * (and stopped again when the client closes stdin).
 *
 * Nothing but MCP messages reaches stdout. The engine's own log is silent in this process (core/app-folder/boot.ts);
 * the bridge's own problems go to stderr.
 */
import { createInterface } from 'node:readline';
import type { ExitCode } from '../exit.ts';
import { CliError, EXIT } from '../exit.ts';
import type { MainIo } from '../main.ts';
import { sayEngine } from './copy.ts';
import { closeEngine, openEngine } from './open.ts';
import { resolveFolder } from '../link.ts';
import { LOCAL_SERVER } from '../local/index.ts';
import { cliPaths } from '../paths.ts';
import { SessionStore } from '../sessions.ts';
import type { EngineCommandDeps } from './serve.ts';

type JsonRpcId = string | number;
interface JsonRpc {
  readonly jsonrpc?: string;
  readonly id?: JsonRpcId | null;
  readonly method?: string;
  readonly result?: unknown;
  readonly error?: unknown;
}

export interface McpBridgeOptions {
  /** `http://127.0.0.1:<port>`. */
  readonly url: string;
  readonly token: string;
  readonly input: NodeJS.ReadableStream;
  readonly write: (line: string) => void;
  readonly warn?: (line: string) => void;
  readonly fetch?: typeof fetch;
  /**
   * The project (and the folder of it) the client works in (`--project <id>`, cc/areas-link): sent with every message,
   * so the engine's tools default to it (`remember`, `recall_memory`, `list_sessions`…).
   */
  readonly place?: { readonly projectId: string; readonly focusPath: string | null };
}

/** The headers naming the client's project and folder (the engine's server/features/mcp/http.ts reads them). */
export const MCP_PROJECT_HEADER = 'x-code-project';
export const MCP_FOCUS_HEADER = 'x-code-focus';

const isRequest = (message: JsonRpc): message is JsonRpc & { readonly id: JsonRpcId } =>
  typeof message.method === 'string' && (typeof message.id === 'string' || typeof message.id === 'number');

/** The messages of an event stream's `data:` fields, in order. */
async function* sseMessages(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  const reader = body.getReader();
  const flush = function* (block: string): Generator<string> {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (data !== '') yield data;
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    for (let cut = buffer.search(/\r?\n\r?\n/); cut !== -1; cut = buffer.search(/\r?\n\r?\n/)) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut).replace(/^\r?\n\r?\n/, '');
      yield* flush(block);
    }
  }
  yield* flush(buffer);
}

/** Runs the bridge until `input` ends and every message sent is answered. Resolves with the MCP session id used. */
export async function bridgeMcp(options: McpBridgeOptions): Promise<string | null> {
  const send = options.fetch ?? fetch;
  const warn = options.warn ?? (() => undefined);
  // Set by a reply inside forward() (a closure), so the loop below must not narrow it to its first value.
  let sessionId = null as string | null;
  let protocolVersion: string | null = null;
  /** Until the session exists, messages go one at a time (initialize names it); then side by side (an elicitation's
   * answer must reach the engine while the call that asked is still open). */
  let ordered: Promise<void> = Promise.resolve();
  const inFlight = new Set<Promise<void>>();

  const emit = (text: string): void => {
    // One message per line: re-serialise, so a pretty-printed body never breaks the framing.
    try {
      options.write(JSON.stringify(JSON.parse(text)));
    } catch {
      warn(`mcp: the engine sent something that is not JSON (${String(text.length)} characters), dropped`);
    }
  };
  const failure = (message: JsonRpc, text: string): void => {
    if (isRequest(message))
      options.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: text } }));
    else warn(`mcp: ${text}`);
  };

  const forward = async (line: string): Promise<void> => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      parsed = null;
    }
    // A batch (an array) passes as it is; anything that is not a message at all is answered here.
    if (typeof parsed !== 'object' || parsed === null) {
      options.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
      return;
    }
    const message: JsonRpc = parsed;
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${options.token}`,
    };
    if (options.place !== undefined) {
      headers[MCP_PROJECT_HEADER] = options.place.projectId;
      if (options.place.focusPath !== null) headers[MCP_FOCUS_HEADER] = encodeURIComponent(options.place.focusPath);
    }
    if (sessionId !== null) headers['mcp-session-id'] = sessionId;
    if (protocolVersion !== null) headers['mcp-protocol-version'] = protocolVersion;
    let response: Response;
    try {
      response = await send(`${options.url}/mcp`, { method: 'POST', headers, body: line });
    } catch (error) {
      failure(
        message,
        sayEngine('errors.engineGone', { message: error instanceof Error ? error.message : String(error) }),
      );
      return;
    }
    const named = response.headers.get('mcp-session-id');
    if (named !== null) sessionId = named;
    if (response.status === 202 || response.body === null) {
      await response.body?.cancel();
      return;
    }
    const type = response.headers.get('content-type') ?? '';
    if (type.includes('text/event-stream')) {
      for await (const data of sseMessages(response.body)) emit(data);
      return;
    }
    const text = await response.text();
    let answer: JsonRpc | null;
    try {
      answer = JSON.parse(text) as JsonRpc;
    } catch {
      answer = null;
    }
    if (answer !== null && answer.jsonrpc === '2.0') {
      if (message.method === 'initialize' && typeof answer.result === 'object' && answer.result !== null) {
        const version = (answer.result as { protocolVersion?: unknown }).protocolVersion;
        if (typeof version === 'string') protocolVersion = version;
      }
      emit(text);
      return;
    }
    failure(
      message,
      response.status === 404 ? sayEngine('errors.noMcp') : `the engine answered ${String(response.status)}`,
    );
  };

  const lines = createInterface({ input: options.input, crlfDelay: Infinity });
  for await (const raw of lines) {
    const line = raw.trim();
    if (line === '') continue;
    const run = (): Promise<void> => forward(line);
    if (sessionId === null) {
      ordered = ordered.then(run, run);
      await ordered;
    } else {
      const job = run().catch((error: unknown) => {
        warn(`mcp: ${error instanceof Error ? error.message : String(error)}`);
      });
      inFlight.add(job);
      void job.finally(() => inFlight.delete(job));
    }
  }
  await Promise.all([...inFlight]);
  if (sessionId !== null) {
    // Ends the engine's side of the session (best effort: an engine that already stopped needs nothing).
    await send(`${options.url}/mcp`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${options.token}`, 'mcp-session-id': sessionId },
    })
      .then((response) => response.body?.cancel())
      .catch(() => undefined);
  }
  return sessionId;
}

export async function mcpMain(argv: readonly string[], io: MainIo, deps: EngineCommandDeps = {}): Promise<ExitCode> {
  if (argv.includes('--help') || argv.includes('-h')) {
    io.stderr.write(`${sayEngine('help.mcp')}\n`);
    return EXIT.ok;
  }
  let projectId: string | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '') continue;
    const next = argv[i + 1];
    if (arg === '--project' && next !== undefined && !next.startsWith('--')) {
      projectId = next;
      i += 1;
    } else throw new CliError(EXIT.usage, sayEngine('errors.unknownFlag', { flag: arg }));
  }
  const place = projectId === null ? undefined : await mcpPlace(io, projectId);
  const engine = await openEngine({ ...deps, env: io.env });
  deps.onOpen?.(engine);
  try {
    await bridgeMcp({
      url: engine.url,
      token: engine.attach.token,
      input: io.stdin,
      write: (line) => io.stdout.write(`${line}\n`),
      warn: (line) => io.stderr.write(`${line}\n`),
      ...(place === undefined ? {} : { place }),
    });
  } finally {
    await closeEngine(engine);
  }
  return EXIT.ok;
}

/**
 * The project the bridge names and the folder of it it runs in: the focus comes from this machine's links (the link
 * resolver, ../link.ts) only when the folder resolves to that same project; otherwise the project alone.
 */
async function mcpPlace(io: MainIo, projectId: string): Promise<{ projectId: string; focusPath: string | null }> {
  try {
    const local = await new SessionStore(cliPaths(io.env).sessions, io.cwd).links(LOCAL_SERVER);
    const found = await resolveFolder({ folder: io.cwd, local });
    return { projectId, focusPath: found?.projectId === projectId ? found.focusPath : null };
  } catch {
    return { projectId, focusPath: null };
  }
}
