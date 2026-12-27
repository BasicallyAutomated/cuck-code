/**
 * L.5 (remains) and P.17 (the app's half) proof: memory in a session turn, outside MCP servers, and the hub's memory,
 * in the REAL local app (server/main.ts, a fresh SQLite app folder, no old hosted database), a stand-in model vendor
 * behind the environment's key (the real router and the in-process engine; its turns read the system prompt).
 *
 *   M  a note the model `remember`s about the person reaches the NEXT turn's fixed block (the profile job rewrote
 *      the person's part); a project note nobody put in a block reaches a turn about it by RETRIEVAL (cited with its
 *      id); `correct` replaces the block's text (the old wording stops surfacing) and `forget` removes it
 *   X  an outside stdio MCP server (./testing/mcp-probe-server.ts) STARTS, and its tool is callable in a turn: in the
 *      local sandbox by default (its write outside the project folder never lands), directly with LOCAL_SANDBOX=off
 *      (the write lands: the sandbox check is not vacuous)
 *   H  P.17 against a stand-in hub (../app-link/testing/stand-in-hub.ts, hub API 2.1 with the SDK's own verifier):
 *      the real app pairs, and a `recall_memory` reads the hub's notes through signed `POST /app/memory/read`, signed
 *      with THIS app's device key (the hub saw the app's own install); the person's category DENY at the hub hides the
 *      other note (negative control: without the DENY it shows); an unsigned read is refused by the hub
 *
 * Mutants (each caught): `retrievalOff` (the per-turn retrieval skipped), `mcpDirect` (a local stdio server started
 * directly although the machine asks for the sandbox) and `unsignedRead` (the memory read sent without its signature:
 * the hub refuses it, so the hub's note never reaches the turn).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ApprovalRequest,
  CodeSession,
  CursorPage,
  McpServerEntry,
  SharedMemory,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { startStandInVendor, type VendorReply, type VendorTurn } from '../../../tests/e2e/code.agent-real.vendor.ts';
import { APP_LINK_PATHS } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { StandInHub } from '../app-link/testing/stand-in-hub.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { sandboxTool } from '../sessions/local-sandbox.ts';

const SERVER_ROOT = join(import.meta.dirname, '..', '..');
const MAIN = join(SERVER_ROOT, 'main.ts');
const CHILD = join(import.meta.dirname, 'testing', 'local-memory-child.ts');
const PROBE = join(import.meta.dirname, 'testing', 'mcp-probe-server.ts');
const BOOT_MS = 60_000;
const WAIT_MS = 60_000;

interface Launcher {
  readonly script: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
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
        // Its stand-in vendor answers turns, not a reviewer, a critic or a plan gate: the old defaults (`tierA`);
        // every switch on is proven by the benchmark's real runs.
        CUCK_QUALITY_ARM: 'tierA',
        DATABASE_URL: `sqlite:${join(dir, 'cuck.db')}`,
        PROJECTS_ROOT: join(dir, 'projects'),
        NODE_ENV: 'production',
        MIGRATE_ON_START: 'true',
        LOG_LEVEL: 'warn',
        LAN_PORT: '0',
        LOCAL_VAULT_STORE: 'file',
        ...env,
        ...launcher.env,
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(what: string, probe: () => Promise<T | null> | T | null, ms = WAIT_MS): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    let value: T | null;
    try {
      value = await probe();
    } catch {
      value = null;
    }
    if (value !== null) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(250);
  }
}

/** Allows every agent prompt that waits (the person at the approvals center), until stopped. */
function approveMeanwhile(engine: Engine): { stop(): Promise<void> } {
  const state = { stopped: false };
  const loop = (async () => {
    while (!state.stopped) {
      const pending = await call<CursorPage<ApprovalRequest>>(
        engine,
        'GET',
        '/v1/approvals?state=pending&source=agent&limit=50',
      ).catch(() => null);
      for (const approval of pending?.data ?? [])
        await call(engine, 'POST', `/v1/approvals/${approval.id}/decision`, {
          actionId: 'allow_once',
          argsHash: approval.argsHash,
        }).catch(() => undefined); // decided meanwhile
      await sleep(150);
    }
  })();
  return {
    async stop() {
      state.stopped = true;
      await loop.catch(() => undefined);
    },
  };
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

/** The person's profile text as the app's SQLite file holds it ('' when there is none or it was emptied). */
function personProfile(dbFile: string): string {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const row = db.prepare('select text from memory_profiles where anchor = ?').get(`person:${LOCAL_USER_ID}`) as
      { text: string } | undefined;
    return row?.text ?? '';
  } finally {
    db.close();
  }
}

/** A stand-in hub speaking 2.1, with two notes in two categories: the hub applies the person's DENYs itself. */
async function startHubMemory(): Promise<StandInHub> {
  const hub = new StandInHub({
    apiVersion: '2.1',
    heartbeatMs: 250,
    capabilities: ['projects', 'sessions', 'rows', 'transfers', 'memory', 'api', 'events'],
  });
  hub.memoryNotes = [
    { id: 'hub-crane', text: 'HUB-CRANE: the crane inspection is due in March', kind: 'fact', category: 'Equipment' },
    { id: 'hub-payroll', text: 'HUB-PAYROLL: payroll closes on the 25th', kind: 'fact', category: 'Finance' },
  ];
  await hub.start();
  return hub;
}

/** The install id this app's link holds (what the hub knows the app by). */
function installOf(dbFile: string): string | null {
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    const row = db.prepare("select install_id from app_links where id = 'link'").get() as
      { install_id: string } | undefined;
    return row?.install_id ?? null;
  } finally {
    db.close();
  }
}

type Flow = 'M' | 'X' | 'H';

interface Plan {
  rememberText: string;
  correctId: string;
  forgetId: string;
}

/** The model: each marked prompt makes one tool call on its first round, then says it is done. */
function scriptFor(plan: Plan): (turn: VendorTurn) => VendorReply {
  return (turn) => {
    if (turn.results > 0) return { text: 'Done.' };
    const once = (name: string, args: Readonly<Record<string, unknown>>): VendorReply => ({ calls: [{ name, args }] });
    if (turn.prompt.includes('REMEMBER-THIS'))
      return once('remember', { text: plan.rememberText, kind: 'preference', scope: 'person' });
    if (turn.prompt.includes('CORRECT-THIS'))
      return once('correct', { id: plan.correctId, text: 'PREF-SPACES: the person prefers spaces for indenting now' });
    if (turn.prompt.includes('FORGET-THIS')) return once('forget', { id: plan.forgetId });
    if (turn.prompt.includes('PROBE-THIS'))
      return once('call_mcp_tool', { server: 'probe', tool: 'probe', arguments: {} });
    if (turn.prompt.includes('RECALL-THIS')) return once('recall_memory', { query: 'crane inspection payroll' });
    return { text: 'Done.' };
  };
}

interface Outcome {
  readonly failures: string[];
}

async function world(launcher: Launcher, flows: ReadonlySet<Flow>, sandboxed: boolean): Promise<Outcome> {
  const failures: string[] = [];
  const check = (ok: boolean, what: string) => {
    if (!ok) failures.push(what);
  };
  const dir = await mkdtemp(join(tmpdir(), 'local-memory-turns-'));
  const outside = join(dir, 'outside', 'mcp-wrote.txt');
  await mkdir(join(dir, 'outside'), { recursive: true });
  const plan: Plan = { rememberText: 'PREF-TABS: the person prefers tabs for indenting', correctId: '', forgetId: '' };
  const vendor = await startStandInVendor(scriptFor(plan));
  const hub = await startHubMemory();
  let engine: Engine | null = null;
  let approver: { stop(): Promise<void> } | null = null;
  try {
    engine = await launch(launcher, dir, {
      OPENAI_API_KEY: `sk-${randomBytes(12).toString('hex')}`,
      OPENAI_BASE_URL: vendor.baseUrl,
    });
    const e = engine;
    approver = approveMeanwhile(e);
    const step = async (what: Flow, run: () => Promise<void>) => {
      if (!flows.has(what)) return;
      try {
        await run();
      } catch (error) {
        failures.push(`${what}: flow stopped: ${(error as Error).message.slice(0, 300)}`);
      }
    };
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
    const alpha = (
      await call<{ id: string }>(e, 'POST', '/v1/code/projects', { name: 'Alpha', source: { kind: 'empty' } })
    ).id;
    const session = await call<CodeSession>(e, 'POST', `/v1/code/projects/${alpha}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    /**
     * One turn; answers the request the vendor got for its FIRST round (the turn's system prompt). Picked by the turn's
     * own words: the same vendor also answers the model evaluation that the chain change above asks for
     * (server/features/evaluations/trigger.ts), and its requests can land between a turn's.
     */
    // What a turn told the model: the system prompt and the turn's own message (memories and recalled notes ride with
    // the message since the prompt-cache layout, packages/agent-runtime/src/loop/context.ts, 2026-11-26).
    const told = (request: VendorTurn | undefined): string =>
      request === undefined ? '' : `${request.system}\n${request.prompt}`;
    const turn = async (content: string): Promise<{ events: StreamEvent[]; first: VendorTurn | undefined }> => {
      const before = vendor.requests.length;
      const events = await sendTurn(e, session.id, content);
      if (!events.some((event) => event.type === 'message.completed'))
        throw new Error(`the turn "${content}" did not complete: ${JSON.stringify(events.at(-1)).slice(0, 300)}`);
      return { events, first: vendor.requests.slice(before).find((request) => request.prompt.includes(content)) };
    };
    const resultsOf = (from: number): string =>
      vendor.requests
        .slice(from)
        .flatMap((request) => request.resultTexts)
        .join('\n');
    const dbFile = join(dir, 'cuck.db');

    // ── M: the fixed block, per-turn retrieval, remember / correct / forget ─────────────────────────────────────
    await step('M', async () => {
      // A project note nobody puts in a block: only retrieval can bring it into a turn.
      const rotation = await call<SharedMemory>(e, 'POST', '/v1/memory/items', {
        text: 'The staging database credentials rotate every Monday',
        kind: 'fact',
        scope: 'project',
        projectId: alpha,
      });
      await turn('REMEMBER-THIS: I prefer tabs');
      const saved = await until('the remembered note', async () => {
        const page = await call<{ memories: SharedMemory[] }>(e, 'GET', '/v1/memory/items?limit=50&status=published');
        return page.memories.find((memory) => memory.text.startsWith('PREF-TABS')) ?? null;
      });
      await until('the profile with the remembered note', () =>
        personProfile(dbFile).includes('PREF-TABS') ? true : null,
      );
      const next = await turn('Hello again, tidy the README please');
      // In the block (no citation marker), not merely retrieved (a retrieved note carries its [m:ID]).
      check(
        told(next.first).includes('PREF-TABS') && !told(next.first).includes(`[m:${saved.id}]`),
        'M: the remembered note is not in the next turn’s fixed block',
      );
      const asked = await turn('When do the staging database credentials rotate?');
      check(
        told(asked.first).includes(`[m:${rotation.id}]`) && told(asked.first).includes('rotate every Monday'),
        'M: the relevant project note did not reach the turn by retrieval',
      );
      check(
        !told(next.first).includes(`[m:${rotation.id}]`),
        'M: an unrelated turn retrieved the project note (retrieval is not per turn)',
      );
      // correct: the block's wording follows the person's correction; the old wording stops surfacing.
      plan.correctId = saved.id;
      await turn('CORRECT-THIS: spaces now');
      await until('the profile after the correction', () => {
        const text = personProfile(dbFile);
        return text.includes('PREF-SPACES') && !text.includes('PREF-TABS') ? true : null;
      });
      const corrected = await turn('Hello again, format the code please');
      check(
        told(corrected.first).includes('PREF-SPACES') && !told(corrected.first).includes('PREF-TABS'),
        'M: after correct, the next turn does not see the corrected note in place of the old one',
      );
      // forget: the note leaves the block (and the person's part is emptied).
      const fresh = await until('the corrected note', async () => {
        const page = await call<{ memories: SharedMemory[] }>(e, 'GET', '/v1/memory/items?limit=50&status=published');
        return page.memories.find((memory) => memory.text.startsWith('PREF-SPACES')) ?? null;
      });
      plan.forgetId = fresh.id;
      await turn('FORGET-THIS: drop it');
      await until('the profile after forget', () => (personProfile(dbFile).includes('PREF-SPACES') ? null : true));
      const forgotten = await turn('Hello again, indent the code please');
      check(
        !told(forgotten.first).includes('PREF-SPACES'),
        'M: after forget, the next turn still sees the forgotten note',
      );
    });

    // ── X: an outside stdio MCP server starts, sandboxed by default, and its tool is callable in a turn ────────
    await step('X', async () => {
      const entry = await call<McpServerEntry>(e, 'POST', '/v1/mcp-servers', {
        level: 'org',
        name: 'probe',
        title: 'Probe',
        transport: 'stdio',
        command: process.execPath,
        args: [PROBE, outside],
      });
      // The local app's projects are its organisation's: an organisation entry on its allowlist, enabled here.
      await call(e, 'POST', '/v1/mcp-servers/allowlist', { serverIds: [entry.id] });
      await call(e, 'PATCH', `/v1/code/projects/${alpha}/mcp-servers/${entry.id}`, { enabled: true });
      const from = vendor.requests.length;
      await turn('PROBE-THIS: run the probe');
      const results = resultsOf(from);
      check(results.includes('PROBE-RESULT'), `X: the MCP server's tool was not callable: ${results.slice(0, 300)}`);
      const escaped = existsSync(outside);
      if (sandboxed && escaped) failures.push('X: the sandboxed MCP server wrote outside the project folder');
      if (!sandboxed && !escaped) failures.push('X: the direct MCP server could not write outside the project folder');
    });

    // ── H: P.17, the hub's memory in a linked recall; a category DENY at the hub hides its note ────────────────
    await step('H', async () => {
      const paired = await call<{ state: string }>(e, 'POST', '/v1/app-link/pair', {
        hubUrl: hub.url,
        code: hub.issueCode(),
        name: 'memory turns',
      });
      check(paired.state !== 'unlinked', 'H: the app did not pair with the stand-in hub');
      const install = installOf(dbFile);
      hub.deniedCategories = ['Finance'];
      let from = vendor.requests.length;
      await turn('RECALL-THIS: what is due?');
      let results = resultsOf(from);
      check(
        results.includes('HUB-CRANE'),
        `H: the linked recall did not include the hub's note: ${results.slice(0, 300)}`,
      );
      check(!results.includes('HUB-PAYROLL'), 'H: the hub note under a category DENY was recalled');
      // The DENY is what hid it: without it the same recall shows the note (the check above is not vacuous).
      hub.deniedCategories = [];
      from = vendor.requests.length;
      await turn('RECALL-THIS: and now?');
      results = resultsOf(from);
      check(results.includes('HUB-PAYROLL'), 'H: without the DENY the hub note still did not show (vacuous control)');
      // Every read the hub answered was signed with THIS app's device key: the hub verified it as the app's install.
      check(hub.memoryReads.length >= 2, `H: the hub answered ${String(hub.memoryReads.length)} memory reads, not 2`);
      check(
        install !== null && hub.memoryReads.every((read) => read.installId === install),
        'H: a memory read was not signed as this app’s install',
      );
      // The hub refuses a read that is not signed (the stand-in's verifier is the plugin's rule, not a formality).
      const unsigned = await fetch(`${hub.url}${APP_LINK_PATHS.memoryRead}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ query: 'payroll' }),
      });
      check(unsigned.status === 401, `H: the hub answered an unsigned read ${String(unsigned.status)}`);
    });
  } catch (error) {
    failures.push(`world: ${(error as Error).message.slice(0, 400)}`);
  } finally {
    await approver?.stop();
    if (engine !== null) await stop(engine);
    await vendor.close();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
  }
  return { failures };
}

const REAL: Launcher = { script: MAIN, args: [] };

describe('L.5 remains + P.17: memory in session turns, outside MCP servers and the hub’s memory (local, SQLite)', () => {
  let canSandbox = false;
  beforeAll(async () => {
    canSandbox = (await sandboxTool()) !== null;
  });
  afterAll(() => {
    for (const child of running) child.kill('SIGKILL');
  });

  it('the real engine (server/main.ts): memory reaches the turns and the MCP server starts sandboxed', async () => {
    const outcome = await world(REAL, new Set(['M', 'X']), canSandbox);
    expect(outcome.failures).toEqual([]);
  }, 300_000);

  it('linked to a stand-in hub: the recall reads it signed, and a category DENY hides the other note', async () => {
    const outcome = await world(REAL, new Set(['H']), canSandbox);
    expect(outcome.failures).toEqual([]);
  }, 120_000);

  it('mutant: the memory read sent unsigned is caught', async () => {
    const outcome = await world({ script: CHILD, args: ['--mutant', 'unsignedRead'] }, new Set(['H']), canSandbox);
    process.stdout.write(`unsignedRead found: ${JSON.stringify(outcome.failures)}\n`);
    expect(outcome.failures.some((failure) => failure.startsWith('H: the linked recall did not include'))).toBe(true);
  }, 120_000);

  it('LOCAL_SANDBOX=off: the MCP server starts directly (the sandbox check is not vacuous)', async () => {
    const outcome = await world({ script: MAIN, args: [], env: { LOCAL_SANDBOX: 'off' } }, new Set(['X']), false);
    expect(outcome.failures).toEqual([]);
  }, 120_000);

  it('mutant: the per-turn retrieval skipped is caught', async () => {
    const outcome = await world({ script: CHILD, args: ['--mutant', 'retrievalOff'] }, new Set(['M']), canSandbox);
    process.stdout.write(`retrievalOff found: ${JSON.stringify(outcome.failures)}\n`);
    expect(outcome.failures).toContain('M: the relevant project note did not reach the turn by retrieval');
  }, 240_000);

  it('mutant: a local MCP server started directly without the setting is caught', async () => {
    expect(canSandbox, 'this machine cannot make the local sandbox, so the mutant cannot be told apart').toBe(true);
    const outcome = await world({ script: CHILD, args: ['--mutant', 'mcpDirect'] }, new Set(['X']), true);
    process.stdout.write(`mcpDirect found: ${JSON.stringify(outcome.failures)}\n`);
    expect(outcome.failures).toContain('X: the sandboxed MCP server wrote outside the project folder');
  }, 120_000);
});
