/**
 * L.5 proof: memory (with documents), MCP, skills and hooks in the REAL local app (server/main.ts, a fresh SQLite app
 * folder, the environment the desktop app gives it). Vectors as BLOBs: an OpenAI-compatible embeddings stand-in behind
 * MEMORY_EMBEDDINGS_* (the real ApiEmbedder and the
 * real embed jobs), a stand-in model vendor behind the environment's key (the real router and the in-process engine).
 *
 *   A  notes are written (two projects); recall finds one by MEANING alone (a word it does not contain: the vector)
 *      and one by its WORDS alone (the embedder down for that query: `embedder-down`, still found)
 *   B  a project's document is recalled for THAT project only (the other project's brief says the same word)
 *   C  an MCP client over loopback with the launch token lists the tools and calls one (`whoami` answers the local
 *      user, `recall_memory` answers A and B); without the token, or with a wrong one, it is refused (401)
 *   D  a skill and a hook run in a session turn: `/name` puts the skill's instructions in the turn the vendor gets,
 *      and the project's reviewed UserPromptSubmit hook runs (its file is written, its run is recorded)
 *
 * Negative control: the same engine without the L.5 modules (./testing/local-memory-child.ts --without) fails.
 * Mutant: recall without its project fence (--mutant fenceOff) recalls the other project's note and is caught.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, describe, expect, it } from 'vitest';
import { TestEmbedder } from '@cuckcode/memory';
import type {
  CodeHook,
  CodeHookList,
  CodeSession,
  SharedMemory,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { startStandInVendor, type StandInVendor } from '../../../tests/e2e/code.agent-real.vendor.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';

const SERVER_ROOT = join(import.meta.dirname, '..', '..');
const MAIN = join(SERVER_ROOT, 'main.ts');
const CHILD = join(import.meta.dirname, 'testing', 'local-memory-child.ts');
const BOOT_MS = 60_000;
const WAIT_MS = 60_000;
/** The modules L.5 brings to the local app (their ids). */
const L5_MODULES = ['memory', 'memory-documents', 'mcp', 'skills', 'hooks', 'tool-library', 'mcp-servers', 'chat'];
const SKILL_MARKER = 'SKILL-BODY-7f3a';

interface Launcher {
  readonly script: string;
  readonly args: readonly string[];
}
const REAL: Launcher = { script: MAIN, args: [] };
const WITHOUT: Launcher = { script: CHILD, args: ['--without', L5_MODULES.join(',')] };
const FENCE_OFF: Launcher = { script: CHILD, args: ['--mutant', 'fenceOff'] };

/** An OpenAI-compatible embeddings stand-in: TestEmbedder's vectors (768-d), down for any text saying "offline". */
async function startEmbeddings(): Promise<{ readonly url: string; readonly calls: string[]; close(): Promise<void> }> {
  const embedder = new TestEmbedder({ dimensions: 768, concepts: { car: ['automobile', 'vehicle', 'sedan'] } });
  const calls: string[] = [];
  const server: Server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
    request.on('end', () => {
      const input = (JSON.parse(body) as { input: string[] }).input;
      calls.push(...input);
      if (request.url !== '/v1/embeddings' || input.some((text) => text.includes('offline'))) {
        response.writeHead(503).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ data: input.map((text, index) => ({ index, embedding: embedder.vector(text) })) }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    url: `http://127.0.0.1:${String(port)}/v1`,
    calls,
    close: () =>
      new Promise((resolve) =>
        server.close(() => {
          resolve();
        }),
      ),
  };
}

interface Engine {
  readonly port: number;
  readonly token: string;
  readonly child: ChildProcess;
  readonly exited: Promise<number | string | null>;
}

const running = new Set<ChildProcess>();

function launch(launcher: Launcher, dir: string, env: Readonly<Record<string, string>>): Promise<Engine> {
  const token = randomBytes(32).toString('hex');
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [launcher.script, ...launcher.args], {
      env: {
        PATH: process.env['PATH'],
        HOME: dir,
        HOST: '127.0.0.1',
        PORT: '0',
        LOCAL_TOKEN: token,
        DATABASE_URL: `sqlite:${join(dir, 'cuck.db')}`,
        PROJECTS_ROOT: join(dir, 'projects'),
        NODE_ENV: 'production',
        MIGRATE_ON_START: 'true',
        LOG_LEVEL: 'warn',
        LAN_PORT: '0',
        LOCAL_VAULT_STORE: 'file',
        ...env,
      },
      cwd: SERVER_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    running.add(child);
    const exited = new Promise<number | string | null>((resolve) =>
      child.once('exit', (code, signal) => {
        running.delete(child);
        resolve(code ?? signal);
      }),
    );
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`no engine-ready line within ${String(BOOT_MS)} ms: ${err.slice(-2000)}`));
    }, BOOT_MS);
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
    void exited.then(() => {
      clearTimeout(timer);
      fail(new Error(`the engine exited before it was ready: ${err.slice(-2000)}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match === null) return;
      clearTimeout(timer);
      done({ port: Number(match[1]), token, child, exited });
    });
  });
}

async function stop(engine: Engine): Promise<void> {
  if (engine.child.exitCode === null && engine.child.signalCode === null) engine.child.kill('SIGTERM');
  await engine.exited;
}

async function call<T>(engine: Engine, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${engine.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (response.status !== 200) throw new Error(`${method} ${path}: ${String(response.status)} ${text.slice(0, 400)}`);
  return (text === '' ? null : JSON.parse(text)) as T;
}

/** An MCP client over loopback (Streamable HTTP), as `cuck mcp` forwards one: initialize, then requests. */
class McpOverLoopback {
  private session = '';
  private next = 1;
  private readonly engine: Engine;
  private readonly token: string | null;
  constructor(engine: Engine, token: string | null) {
    this.engine = engine;
    this.token = token;
  }

  private async post(body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
    const response = await fetch(`http://127.0.0.1:${String(this.engine.port)}/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...(this.token === null ? {} : { authorization: `Bearer ${this.token}` }),
        ...(this.session === '' ? {} : { 'mcp-session-id': this.session }),
      },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    if (response.headers.get('mcp-session-id') !== null) this.session = response.headers.get('mcp-session-id') ?? '';
    const data = text.startsWith('event:')
      ? (text
          .split('\n')
          .filter((line) => line.startsWith('data: '))
          .map((line) => JSON.parse(line.slice(6)) as Record<string, unknown>)
          .at(-1) ?? {})
      : text === ''
        ? {}
        : (JSON.parse(text) as Record<string, unknown>);
    return { status: response.status, json: data };
  }

  /** The status `initialize` answers (200 opens the session). */
  async initialize(): Promise<number> {
    const answer = await this.post({
      jsonrpc: '2.0',
      id: this.next++,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } },
    });
    if (answer.status === 200) await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    return answer.status;
  }

  async tools(): Promise<string[]> {
    const answer = await this.post({ jsonrpc: '2.0', id: this.next++, method: 'tools/list' });
    const result = answer.json['result'] as { tools: { name: string }[] } | undefined;
    return result?.tools.map((tool) => tool.name) ?? [];
  }

  async call(name: string, args: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    const answer = await this.post({
      jsonrpc: '2.0',
      id: this.next++,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    const result = answer.json['result'] as
      { isError: boolean; structuredContent?: Record<string, unknown> } | undefined;
    return result === undefined || result.isError ? null : (result.structuredContent ?? {});
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(what: string, probe: () => Promise<T | null>, ms = WAIT_MS): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await probe().catch(() => null);
    if (value !== null) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(200);
  }
}

/** The events of one reply until it ends. */
async function sendTurn(engine: Engine, sessionId: string, content: string): Promise<StreamEvent[]> {
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}/v1/code/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${engine.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      clientMessageId: `q-${randomBytes(4).toString('hex')}`,
      assistantClientMessageId: `r-${randomBytes(4).toString('hex')}`,
      content,
    }),
    signal: AbortSignal.timeout(WAIT_MS),
  });
  if (response.status !== 200 || response.body === null) throw new Error(`send: ${String(response.status)}`);
  const events: StreamEvent[] = [];
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)) as StreamEvent);
      newline = buffer.indexOf('\n');
    }
  }
  return events;
}

const ids = (answer: Record<string, unknown> | null, key: 'notes' | 'documents'): string[] =>
  ((answer?.[key] ?? []) as { id?: string; projectId?: string }[]).map((item) => item.id ?? item.projectId ?? '');

/** One world: a fresh app folder, the four flows, and what each found wrong (empty on the real engine). */
async function world(launcher: Launcher): Promise<string[]> {
  const failures: string[] = [];
  const check = (ok: boolean, what: string) => {
    if (!ok) failures.push(what);
  };
  const dir = await mkdtemp(join(tmpdir(), 'local-memory-'));
  const embeddings = await startEmbeddings();
  const vendor: StandInVendor = await startStandInVendor(() => ({ text: 'Done.' }));
  let engine: Engine | null = null;
  try {
    engine = await launch(launcher, dir, {
      MEMORY_EMBEDDINGS_URL: embeddings.url,
      MEMORY_EMBEDDINGS_KEY: 'embeddings-stand-in',
      OPENAI_API_KEY: `sk-${randomBytes(12).toString('hex')}`,
      OPENAI_BASE_URL: vendor.baseUrl,
    });
    const e = engine;
    const step = async (what: string, run: () => Promise<void>) => {
      try {
        await run();
      } catch (error) {
        failures.push(`${what}: ${(error as Error).message.slice(0, 300)}`);
      }
    };
    const project = async (name: string) =>
      (await call<{ id: string }>(e, 'POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).id;
    const alpha = await project('Alpha');
    const beta = await project('Beta');
    const mcp = new McpOverLoopback(e, e.token);

    // ── C (first half): the launch token opens an MCP session; no token or a wrong one is refused ─────────────
    await step('C', async () => {
      check((await new McpOverLoopback(e, null).initialize()) === 401, 'C: an MCP call with no token was not refused');
      check(
        (await new McpOverLoopback(e, randomBytes(32).toString('hex')).initialize()) === 401,
        'C: an MCP call with a wrong token was not refused',
      );
      check((await mcp.initialize()) === 200, 'C: the launch token did not open an MCP session');
      const tools = await mcp.tools();
      check(tools.includes('recall_memory') && tools.includes('whoami'), `C: tools listed: ${tools.join(',')}`);
      const who = await mcp.call('whoami', {});
      check((who?.['user'] as { id?: string } | null)?.id === LOCAL_USER_ID, 'C: whoami did not answer the local user');
    });

    // ── A: notes, recalled by meaning and by words ────────────────────────────────────────────────────────────
    await step('A', async () => {
      const note = (projectId: string, text: string) =>
        call<SharedMemory>(e, 'POST', '/v1/memory/items', { text, kind: 'fact', scope: 'project', projectId });
      const sedan = await note(alpha, 'The sedan is parked in bay four');
      const van = await note(beta, 'The van is parked in bay nine');
      const otherParked = await note(beta, 'The truck is parked in bay four too');
      // The embed jobs run in the background: the vector recall answers once they did.
      const byMeaning = await until('the vector recall', async () => {
        const answer = await mcp.call('recall_memory', { query: 'automobile', projectId: alpha });
        return ids(answer, 'notes').includes(sedan.id) ? answer : null;
      });
      check(byMeaning['degraded'] === null, 'A: the vector recall was degraded');
      check(
        !ids(byMeaning, 'notes').includes(otherParked.id),
        'A: project Beta’s note came back in project Alpha’s recall',
      );
      // Words only: the embedder refuses this query, the note is still found by its text.
      const byWords = await mcp.call('recall_memory', { query: 'nine offline', projectId: beta });
      check(byWords?.['degraded'] === 'embedder-down', 'A: the embedder-down recall was not marked degraded');
      check(ids(byWords, 'notes').includes(van.id), 'A: the note was not found by its words');
      // The fence: Alpha's recall of words Beta's notes also hold has none of Beta's.
      const fenced = await mcp.call('recall_memory', { query: 'parked bay four', projectId: alpha });
      check(
        ids(fenced, 'notes').includes(sedan.id) && !ids(fenced, 'notes').includes(otherParked.id),
        'A: a note from another project was recalled',
      );
    });

    // ── B: a project document, recalled for that project only ────────────────────────────────────────────────
    await step('B', async () => {
      await call(e, 'PUT', `/v1/code/projects/${alpha}/documents/brief`, {
        body: 'Alpha: the payments rewrite. Freeze on Fridays.',
        baseVersion: null,
      });
      await call(e, 'PUT', `/v1/code/projects/${beta}/documents/brief`, {
        body: 'Beta: the search index. Freeze on Fridays as well.',
        baseVersion: null,
      });
      const recalled = await mcp.call('recall_memory', { query: 'freeze', projectId: alpha });
      const projects = ids(recalled, 'documents');
      check(projects.length === 1 && projects[0] === alpha, `B: documents recalled for Alpha: ${projects.join(',')}`);
    });

    // ── D: a skill and a hook in a session turn ─────────────────────────────────────────────────────────────
    await step('D', async () => {
      await call(e, 'PUT', '/v1/ai-pools', {
        level: 'person',
        ownerId: LOCAL_USER_ID,
        accountIds: [ENV_ACCOUNT_IDS['openai-compatible']],
        borrowFrom: null,
      });
      await call(e, 'PUT', '/v1/models/chains', {
        role: 'coder',
        featureKey: null,
        entries: [{ modelId: 'openai/gpt-5-mini', requires: ['tools'] }],
      });
      await call(e, 'POST', `/v1/code/projects/${alpha}/skills`, {
        level: 'project',
        name: 'release-notes',
        description: 'Write the release notes.',
        body: `Group the changes by area. ${SKILL_MARKER} for $ARGUMENTS`,
      });
      const command = 'printf hooked > hook-ran.txt';
      const hook = await call<CodeHook>(e, 'POST', `/v1/code/projects/${alpha}/hooks`, {
        event: 'UserPromptSubmit',
        matcher: null,
        command,
        timeoutMs: 10_000,
        required: false,
        enabled: false,
      });
      await call(e, 'POST', `/v1/code/projects/${alpha}/hooks/${hook.id}/review`, {
        commandSha256: createHash('sha256').update(command).digest('hex'),
        enable: true,
      });
      const session = await call<CodeSession>(e, 'POST', `/v1/code/projects/${alpha}/sessions`, {
        toolHost: 'server',
        permissionMode: 'ask',
      });
      const events = await sendTurn(e, session.id, '/release-notes the spring release');
      check(
        events.some((event) => event.type === 'message.completed'),
        'D: the turn did not complete',
      );
      const prompts = vendor.requests.map((request) => request.prompt);
      check(
        prompts.some((prompt) => prompt.includes(SKILL_MARKER) && prompt.includes('the spring release')),
        'D: the skill’s instructions did not reach the turn',
      );
      const hooks = await call<CodeHookList>(e, 'GET', `/v1/code/projects/${alpha}/hooks`);
      check(
        hooks.runs.some((run) => run.hookId === hook.id && run.outcome === 'ran'),
        `D: the hook's run was not recorded as ran: ${JSON.stringify(hooks.runs).slice(0, 300)}`,
      );
      const found = findFile(join(dir, 'projects'), 'hook-ran.txt', 6);
      check(
        found !== null && readFileSync(found, 'utf8') === 'hooked',
        'D: the hook did not run in the project folder',
      );
    });
  } catch (error) {
    failures.push(`world: ${(error as Error).message.slice(0, 300)}`);
  } finally {
    if (engine !== null) await stop(engine);
    await vendor.close();
    await embeddings.close();
    await rm(dir, { recursive: true, force: true });
  }
  return failures;
}

function findFile(folder: string, name: string, depth: number): string | null {
  if (!existsSync(folder)) return null;
  if (existsSync(join(folder, name))) return join(folder, name);
  if (depth === 0) return null;
  for (const entry of readdirSync(folder)) {
    const full = join(folder, entry);
    if (statSync(full).isDirectory()) {
      const found = findFile(full, name, depth - 1);
      if (found !== null) return found;
    }
  }
  return null;
}

describe('L.5: memory, documents, MCP, skills and hooks in the real local app (SQLite)', () => {
  afterAll(() => {
    for (const child of running) child.kill('SIGKILL');
  });

  it('the real engine: every flow holds', async () => {
    expect(await world(REAL)).toEqual([]);
  }, 180_000);

  it('negative control: without the L.5 modules the flows fail', async () => {
    const failures = await world(WITHOUT);
    process.stdout.write(`negative control found: ${JSON.stringify(failures)}\n`);
    expect(failures.some((failure) => failure.startsWith('A'))).toBe(true);
    expect(failures.some((failure) => failure.startsWith('C'))).toBe(true);
    expect(failures.some((failure) => failure.startsWith('D'))).toBe(true);
  }, 180_000);

  it('mutant: recall without its project fence is caught', async () => {
    const failures = await world(FENCE_OFF);
    process.stdout.write(`fenceOff mutant found: ${JSON.stringify(failures)}\n`);
    expect(failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining('a note from another project was recalled'),
        expect.stringContaining('B: documents recalled for Alpha'),
      ]),
    );
  }, 180_000);
});
