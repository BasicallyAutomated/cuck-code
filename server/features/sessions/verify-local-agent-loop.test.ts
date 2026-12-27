/**
 * L.4 part 3 and A2.2 (local) proof: the agent loop in the REAL local app (server/main.ts, a fresh SQLite
 * app folder, the environment the desktop app gives it), each launch its own Node process, a stand-in vendor
 * (tests/e2e/code.agent-real.vendor.ts, OpenAI-compatible, streaming) behind the ENVIRONMENT's key (OPENAI_API_KEY:
 * held in memory, A4h.3), so the call goes through the real router, billing and ledger.
 *
 *   A  a turn runs `run_command` through the project's tool host on its folder, sandboxed by default (the same
 *      command's write outside the folder is refused); its permission card is filed as an approval, with an in-app
 *      notification and its realtime events, and answered THROUGH THE APPROVAL; the command ran only after that; the
 *      calls are on the ledger, priced; the vendor got the environment's key, and no log line has it
 *   B  SIGKILL mid-turn (the vendor holding the second call), relaunch: the reply stays ended (2026-11-26: a
 *      restart nobody asked for never carries on work by itself; ./local-resume.ts). The page re-attaching by its
 *      reply id sees it end with the restart's reason, its command is not run again, the cut-off call is not made
 *      again (two model rounds, one tool call), and the person's next message is answered
 *   C  SIGTERM while a call is in flight: the engine drains, the turn pauses at its next step boundary (`turn.paused`
 *      in the journal, the process exits 0), and the next launch ends it: its next command is never asked or run, and
 *      the next turn's history tells the model that call never ran. (The one turn that DOES resume, the session that
 *      asked for the update, is ../deploys/verify-local-self-turn.test.ts.)
 *
 * Negative control: the same engine without the sessions module (and the modules that need its tables,
 * ../index.ts › localModulesWithout) has no agent (the flow fails).
 * Mutants (./testing/local-loop-child.ts): every open run resumed (B makes its cut-off call again, C asks its next
 * command) and the prompt bypassed (A's command runs with no approval filed) are each caught. Also: LOCAL_SANDBOX=off
 * runs the command directly (the write outside lands), so the sandbox check is not vacuous.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AppNotification,
  ApprovalRequest,
  CodeSession,
  CursorPage,
  LedgerPage,
  Message,
  RealtimeServerFrame,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { startStandInVendor, type StandInVendor, type VendorTurn } from '../../../tests/e2e/code.agent-real.vendor.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { Client } from '../realtime/testing/client.ts';
import { sandboxTool } from './local-sandbox.ts';

const SERVER_ROOT = join(import.meta.dirname, '..', '..');
const MAIN = join(SERVER_ROOT, 'main.ts');
const CHILD = join(import.meta.dirname, 'testing', 'local-loop-child.ts');
const BOOT_MS = 60_000;
const WAIT_MS = 60_000;
/** The environment's key: it must reach the vendor's header, and no log line. */
const CANARY = `sk-canary-${randomBytes(16).toString('hex')}`;

interface Launcher {
  readonly script: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}
const REAL: Launcher = { script: MAIN, args: [] };

/** The environment the desktop app gives the engine (src-tauri/src/engine.rs), a new launch token each launch. */
function launcherEnv(dir: string, token: string, vendor: StandInVendor, extra: Readonly<Record<string, string>>) {
  return {
    PATH: process.env['PATH'],
    HOME: dir,
    HOST: '127.0.0.1',
    PORT: '0',
    LOCAL_TOKEN: token,
    // Its stand-in vendor answers turns, not a reviewer, a critic or a plan gate: the old defaults (`tierA`); every
    // switch on is proven by the benchmark's real runs.
    CUCK_QUALITY_ARM: 'tierA',
    DATABASE_URL: `sqlite:${join(dir, 'cuck.db')}`,
    PROJECTS_ROOT: join(dir, 'projects'),
    NODE_ENV: 'production',
    MIGRATE_ON_START: 'true',
    LOG_LEVEL: 'info',
    LAN_PORT: '0',
    LOCAL_VAULT_STORE: 'file',
    OPENAI_API_KEY: CANARY,
    OPENAI_BASE_URL: vendor.baseUrl,
    ...extra,
  };
}

interface Engine {
  readonly port: number;
  readonly token: string;
  readonly child: ChildProcess;
  /** Resolves with the exit code (or signal) once the process is gone. */
  readonly exited: Promise<number | string | null>;
  /** Lines printed after `engine-ready` (logs). */
  readonly lines: string[];
}

const running = new Set<ChildProcess>();
const logs: string[] = [];

function launch(launcher: Launcher, dir: string, vendor: StandInVendor): Promise<Engine> {
  const token = randomBytes(32).toString('hex');
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [launcher.script, ...launcher.args], {
      env: launcherEnv(dir, token, vendor, launcher.env ?? {}),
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
    const lines: string[] = [];
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`no engine-ready line within ${String(BOOT_MS)} ms: ${err.slice(-2000)}`));
    }, BOOT_MS);
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
      logs.push(chunk.toString('utf8'));
    });
    void exited.then(() => {
      clearTimeout(timer);
      fail(new Error(`the engine exited before it was ready: ${err.slice(-2000)}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      logs.push(line);
      lines.push(line);
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match === null) return;
      clearTimeout(timer);
      done({ port: Number(match[1]), token, child, exited, lines });
    });
  });
}

/** Stops `engine` with `signal` and waits for it to go. */
async function stop(engine: Engine, signal: NodeJS.Signals = 'SIGTERM'): Promise<number | string | null> {
  if (engine.child.exitCode === null && engine.child.signalCode === null) engine.child.kill(signal);
  return engine.exited;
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

/** The SSE events of one reply (sent, or re-attached by its reply id) until it ends or `signal` aborts. */
async function* replyEvents(
  engine: Engine,
  sessionId: string,
  runKey: string,
  content: string,
  signal: AbortSignal,
): AsyncGenerator<StreamEvent> {
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}/v1/code/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${engine.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
    signal,
  });
  if (response.status !== 200 || response.body === null) throw new Error(`send: ${String(response.status)}`);
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.startsWith('data: ')) yield JSON.parse(line.slice(6)) as StreamEvent;
      newline = buffer.indexOf('\n');
    }
  }
}

/** Sends (or re-attaches to) a reply and reads its stream to the end; the person answers any prompt meanwhile. */
async function reattach(engine: Engine, sessionId: string, runKey: string, content: string): Promise<StreamEvent[]> {
  const answering = approveMeanwhile(engine);
  const seen: StreamEvent[] = [];
  try {
    for await (const event of replyEvents(engine, sessionId, runKey, content, AbortSignal.timeout(WAIT_MS)))
      seen.push(event);
  } finally {
    await answering.stop();
  }
  return seen;
}

/**
 * The error a reply's stream ended with, or null when it did not end in one: a `message.error` text, or the note under
 * a reply a restart cut off (it replays as `message.stopped`, with the restart's words as its error).
 */
const endedWith = (events: readonly StreamEvent[]): string | null => {
  const last = events.at(-1);
  if (last?.type === 'message.error') return last.error.message;
  return last?.type === 'message.stopped' ? (last.message.error?.message ?? null) : null;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(what: string, probe: () => Promise<T | null> | T | null, ms = WAIT_MS): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await probe();
    if (value !== null) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

const pendingAgentApprovals = async (engine: Engine): Promise<readonly ApprovalRequest[]> =>
  (await call<CursorPage<ApprovalRequest>>(engine, 'GET', '/v1/approvals?state=pending&source=agent&limit=50')).data;

/** Decides the approval a prompt was filed as (allow once), as the person does in the approvals center. */
const approve = (engine: Engine, approval: ApprovalRequest) =>
  call(engine, 'POST', `/v1/approvals/${approval.id}/decision`, {
    actionId: 'allow_once',
    argsHash: approval.argsHash,
  });

/** Approves every agent prompt that waits, until stopped (the person at the approvals center). */
function approveMeanwhile(engine: Engine): { stop(): Promise<void> } {
  const state = { stopped: false };
  const loop = (async () => {
    while (!state.stopped) {
      for (const approval of await pendingAgentApprovals(engine).catch(() => []))
        await approve(engine, approval).catch(() => undefined); // decided meanwhile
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

/** The session's saved transcript: its assistant replies. */
const replies = async (engine: Engine, sessionId: string): Promise<readonly Message[]> =>
  (await call<CursorPage<Message>>(engine, 'GET', `/v1/code/sessions/${sessionId}/messages?limit=50`)).data.filter(
    (message) => message.role === 'assistant',
  );

const toolCallsOf = (message: Message | undefined): number =>
  message?.parts?.filter((part) => part.type === 'tool_call').length ?? 0;

/** What one world run found wrong (empty on the real engine). */
interface Outcome {
  readonly failures: string[];
}

/** The vendor: each turn's script by the marker its prompt carries ([A], [B], [C]). */
function vendorScript(commands: Readonly<Record<string, readonly string[]>>) {
  return (turn: VendorTurn) => {
    const marker = /\[([A-Z])\]/.exec(turn.prompt)?.[1] ?? '';
    const script = commands[marker] ?? [];
    const next = script[turn.results];
    return next === undefined
      ? { text: `done ${marker}` }
      : { calls: [{ name: 'run_command', args: { command: next } }] };
  };
}

/**
 * One world: a fresh app folder, the three flows, and what each found wrong. `launcher` is the real engine or a
 * mutant; `flows` limits what runs (a mutant needs only the flow that catches it).
 */
async function world(launcher: Launcher, flows: ReadonlySet<'A' | 'B' | 'C'>, sandboxed: boolean): Promise<Outcome> {
  const failures: string[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'local-agent-loop-'));
  const outside = join(dir, 'outside.txt');
  let projectDir = '';
  const commands: Record<string, readonly string[]> = {
    A: [`printf a >> ran-a.txt; printf escaped > ${outside}; true`],
    B: ['printf b >> ran-b.txt'],
    C: ['printf c1 >> ran-c.txt', 'printf c2 >> ran-c.txt'],
  };
  const vendor = await startStandInVendor(vendorScript(commands));
  const engines: Engine[] = [];
  const boot = async (): Promise<Engine> => {
    const engine = await launch(launcher, dir, vendor);
    engines.push(engine);
    return engine;
  };
  const ranText = (name: string) =>
    existsSync(join(projectDir, name)) ? readFileSync(join(projectDir, name), 'utf8') : '';
  const requestsFor = (marker: string) => vendor.requests.filter((request) => request.prompt.includes(`[${marker}]`));
  try {
    let engine = await boot();
    // The app default pays with the environment's key; the coder's chain is a priced model.
    await call(engine, 'PUT', '/v1/ai-pools', {
      level: 'person',
      ownerId: LOCAL_USER_ID,
      accountIds: [ENV_ACCOUNT_IDS['openai-compatible']],
      borrowFrom: null,
    });
    await call(engine, 'PUT', '/v1/models/chains', {
      role: 'coder',
      featureKey: null,
      entries: [{ modelId: 'openai/gpt-5-mini', requires: ['tools'] }],
    });
    const project = await call<{ id: string }>(engine, 'POST', '/v1/code/projects', {
      name: 'Loop',
      source: { kind: 'empty' },
    });
    const session = await call<CodeSession>(engine, 'POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'server',
      permissionMode: 'ask',
    });
    // The project folder is wherever the app put it under PROJECTS_ROOT: found by the marker file A writes.
    const findProject = (name: string): string | null => {
      const walk = (folder: string, depth: number): string | null => {
        if (existsSync(join(folder, name))) return folder;
        if (depth === 0) return null;
        for (const entry of readdirSync(folder)) {
          const full = join(folder, entry);
          if (statSync(full).isDirectory()) {
            const found = walk(full, depth - 1);
            if (found !== null) return found;
          }
        }
        return null;
      };
      return existsSync(join(dir, 'projects')) ? walk(join(dir, 'projects'), 6) : null;
    };

    // ── A: a command through the tool host, its prompt answered through the approval ─────────────────────────
    if (flows.has('A')) {
      const socket = await Client.open(`ws://127.0.0.1:${String(engine.port)}/v1/realtime`);
      socket.send({ kind: 'hello', token: engine.token, cursor: null });
      await socket.take((frame) => frame.kind === 'ready', 'ready');
      let ranBeforeAnswer: boolean | null = null;
      let answered = 0;
      let approvalId: string | null = null;
      const seen: StreamEvent[] = [];
      for await (const event of replyEvents(
        engine,
        session.id,
        'reply-a',
        '[A] run it',
        AbortSignal.timeout(WAIT_MS),
      )) {
        seen.push(event);
        if (event.type !== 'message.part' || event.part.type !== 'permission_request') continue;
        if (event.part.status !== 'pending') continue;
        const cardId = event.part.id;
        const approval = await until('the prompt filed as an approval', async () => {
          const found = (await pendingAgentApprovals(engine)).find(
            (candidate) => (candidate.meta as { permissionRequestId?: string }).permissionRequestId === cardId,
          );
          return found ?? null;
        });
        approvalId = approval.id;
        ranBeforeAnswer = findProject('ran-a.txt') !== null;
        const notes = await call<CursorPage<AppNotification>>(engine, 'GET', '/v1/notifications?limit=50');
        if (!notes.data.some((note) => note.subject?.id === approval.id))
          failures.push('A: no in-app notification names the approval');
        await approve(engine, approval);
        answered += 1;
      }
      if (approvalId === null) failures.push('A: no prompt was filed as an approval');
      if (ranBeforeAnswer === true) failures.push('A: the command ran before its prompt was answered');
      if (!seen.some((event) => event.type === 'message.completed'))
        failures.push(`A: the reply did not complete: ${JSON.stringify(seen.at(-1))}`);
      const cards = seen.flatMap((event) =>
        event.type === 'message.part' && event.part.type === 'permission_request' ? [event.part] : [],
      );
      if (approvalId !== null && cards.at(-1)?.status !== 'allowed')
        failures.push('A: the card was not answered by the approval');
      const found = findProject('ran-a.txt');
      if (found === null) failures.push('A: the command never ran in the project folder');
      else projectDir = found;
      if (ranText('ran-a.txt') !== (found === null ? '' : 'a'))
        failures.push(`A: ran-a.txt is ${ranText('ran-a.txt')}`);
      const escaped = existsSync(outside);
      if (sandboxed && escaped) failures.push('A: the sandboxed command wrote outside the project folder');
      if (!sandboxed && !escaped) failures.push('A: the direct command could not write outside the project folder');
      // Realtime: the approval and its notification were announced on the socket.
      const events = socket.frames.flatMap((frame: RealtimeServerFrame) =>
        frame.kind === 'event' ? [frame.event] : [],
      );
      if (
        approvalId !== null &&
        !events.some((event) => event.type === 'notification.created' && event.notification.subject?.id === approvalId)
      )
        failures.push('A: no notification.created event for the approval arrived');
      if (!events.some((event) => event.type === 'resource.changed'))
        failures.push('A: no resource.changed event arrived');
      socket.close();
      // The ledger: both model calls, priced, under this project; the vendor got the environment's key.
      const ledger = await call<LedgerPage>(engine, 'GET', `/v1/ai-ledger?limit=50&projectId=${project.id}`);
      const priced = ledger.rows.filter((row) => row.outcome === 'ok' && (row.costUsd ?? 0) > 0);
      if (priced.length < 2) failures.push(`A: ledger rows: ${JSON.stringify(ledger.rows).slice(0, 600)}`);
      if (!requestsFor('A').every((request) => request.authorization === `Bearer ${CANARY}`))
        failures.push('A: the vendor did not get the environment’s key');
      if (answered === 0 && approvalId === null && ranText('ran-a.txt') !== '')
        failures.push('A: the command ran with no prompt at all');
    }

    // ── B: SIGKILL mid-turn, relaunch: the reply stays ended (2026-11-26), the person carries on ────────────
    if (flows.has('B')) {
      let held: () => void = () => undefined;
      const hold = { got: false };
      const heldNow = new Promise<void>((resolve) => {
        held = () => {
          hold.got = true;
          resolve();
        };
      });
      const gate = new Promise<void>(() => undefined); // never answered: the process dies under it
      vendor.holdWhen((turn) => {
        if (!turn.prompt.includes('[B]') || turn.results !== 1) return null;
        held();
        return gate;
      });
      const first = new AbortController();
      const driving = (async () => {
        for await (const event of replyEvents(engine, session.id, 'reply-b', '[B] run it', first.signal)) {
          if (
            event.type === 'message.part' &&
            event.part.type === 'permission_request' &&
            event.part.status === 'pending'
          ) {
            const cardId = event.part.id;
            const approval = await until('B: the prompt filed as an approval', async () => {
              const found = (await pendingAgentApprovals(engine)).find(
                (candidate) => (candidate.meta as { permissionRequestId?: string }).permissionRequestId === cardId,
              );
              return found ?? null;
            });
            await approve(engine, approval);
          }
        }
      })().catch(() => undefined);
      await Promise.race([heldNow, sleep(WAIT_MS)]);
      if (!hold.got) failures.push('B: the second call never came');
      if (projectDir === '') projectDir = findProject('ran-b.txt') ?? '';
      const killedAt = ranText('ran-b.txt');
      await stop(engine, 'SIGKILL');
      first.abort();
      await driving;
      vendor.holdWhen(null);
      engine = await boot();
      // The page re-attaches by its reply id: the restart ended the reply, so it sees it end, with the reason, and
      // nothing more runs (a restart nobody asked for never carries on work by itself: ./local-resume.ts).
      const seen = await reattach(engine, session.id, 'reply-b', '[B] run it');
      const ended = endedWith(seen);
      if (!(ended ?? '').includes('restart'))
        failures.push(`B: the re-attached reply did not end with the restart: ${JSON.stringify(seen.at(-1))}`);
      if (killedAt !== 'b') failures.push(`B: before the kill ran-b.txt was ${killedAt}`);
      if (ranText('ran-b.txt') !== 'b') failures.push(`B: the command ran ${ranText('ran-b.txt')} (once is b)`);
      const b = (await replies(engine, session.id)).at(-1);
      if (toolCallsOf(b) !== 1) failures.push(`B: the saved reply has ${String(toolCallsOf(b))} tool calls (one)`);
      const rounds = requestsFor('B').map((request) => request.results);
      if (JSON.stringify(rounds) !== '[0,1]')
        failures.push(`B: vendor rounds ${JSON.stringify(rounds)} ([0,1]: the cut-off call is not made again)`);
      // The person carries on with a message: the session answers it.
      const next = await reattach(engine, session.id, 'reply-b2', '[D] carry on after B');
      if (!next.some((event) => event.type === 'message.completed'))
        failures.push(`B: the next message did not complete: ${JSON.stringify(next.at(-1))}`);
    }

    // ── C: SIGTERM mid-call, the engine drains at the next boundary; the next launch ends the paused turn ─────────
    if (flows.has('C')) {
      let held: () => void = () => undefined;
      const hold = { got: false };
      const heldNow = new Promise<void>((resolve) => {
        held = () => {
          hold.got = true;
          resolve();
        };
      });
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => (release = resolve));
      vendor.holdWhen((turn) => {
        if (!turn.prompt.includes('[C]') || turn.results !== 1) return null;
        held();
        return gate;
      });
      const first = new AbortController();
      const driving = (async () => {
        for await (const event of replyEvents(engine, session.id, 'reply-c', '[C] run both', first.signal)) {
          if (
            event.type === 'message.part' &&
            event.part.type === 'permission_request' &&
            event.part.status === 'pending'
          ) {
            const cardId = event.part.id;
            const approval = await until('C: the prompt filed as an approval', async () => {
              const found = (await pendingAgentApprovals(engine)).find(
                (candidate) => (candidate.meta as { permissionRequestId?: string }).permissionRequestId === cardId,
              );
              return found ?? null;
            });
            await approve(engine, approval);
          }
        }
      })().catch(() => undefined);
      await Promise.race([heldNow, sleep(WAIT_MS)]);
      if (!hold.got) failures.push('C: the second call never came');
      first.abort(); // the page goes away; the turn goes on
      await driving;
      const draining = engine;
      draining.child.kill('SIGTERM');
      await until('C: the engine draining', () =>
        draining.lines.some((line) => line.includes('engine: draining')) ? true : null,
      ).catch((error: unknown) => {
        throw new Error(`${String(error)}; its last lines: ${draining.lines.slice(-6).join(' | ').slice(0, 1500)}`);
      });
      release(); // the call in flight finishes; its next call is the boundary the turn pauses at
      const code = await draining.exited;
      if (code !== 0) failures.push(`C: the drained engine exited with ${String(code)}`);
      if (projectDir === '') projectDir = findProject('ran-c.txt') ?? '';
      const atDrain = ranText('ran-c.txt');
      const journal = new DatabaseSync(join(dir, 'engine-journal.db'), { readOnly: true });
      const kinds = (
        journal.prepare('select kind from agent_journal where session_id = ? order by seq').all(session.id) as {
          kind: string;
        }[]
      ).map((row) => row.kind);
      journal.close();
      if (!kinds.includes('turn.paused')) failures.push(`C: no turn.paused in the journal: ${kinds.join(',')}`);
      vendor.holdWhen(null);
      engine = await boot();
      // The next launch was not asked to continue it (no update of this session restarted the app): the paused turn
      // ends, its next command never asked or run.
      const seen = await reattach(engine, session.id, 'reply-c', '[C] run both');
      const ended = endedWith(seen);
      if (!(ended ?? '').includes('restart'))
        failures.push(`C: the re-attached reply did not end with the restart: ${JSON.stringify(seen.at(-1))}`);
      const asked = await pendingAgentApprovals(engine);
      if (asked.length > 0) failures.push(`C: the next launch asked ${String(asked.length)} prompt(s) (none)`);
      if (atDrain !== 'c1') failures.push(`C: at the drain ran-c.txt was ${atDrain} (c1)`);
      if (ranText('ran-c.txt') !== 'c1') failures.push(`C: ran-c.txt is ${ranText('ran-c.txt')} (c1: c2 never ran)`);
      const rounds = requestsFor('C').map((request) => request.results);
      if (JSON.stringify(rounds) !== '[0,1]') failures.push(`C: vendor rounds ${JSON.stringify(rounds)} ([0,1])`);
      // The person carries on: the next turn's history tells the model the paused call never ran.
      const next = await reattach(engine, session.id, 'reply-c2', '[E] carry on after C');
      if (!next.some((event) => event.type === 'message.completed'))
        failures.push(`C: the next message did not complete: ${JSON.stringify(next.at(-1))}`);
      // (in the history before the person's message: `messages`, not this turn's own `resultTexts`)
      const told = requestsFor('E').some((request) =>
        request.messages.some((message) => message.text.includes('this call never ran')),
      );
      if (!told) failures.push('C: the next turn was not told the paused call never ran');
    }
  } catch (error) {
    failures.push(`the flow stopped: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    for (const engine of engines) await stop(engine, 'SIGKILL');
    await vendor.close();
    await rm(dir, { recursive: true, force: true });
  }
  return { failures };
}

describe('L.4 part 3 / A2.2: the agent loop in the local app, across a crash and a drain', () => {
  let canSandbox = false;
  beforeAll(async () => {
    canSandbox = (await sandboxTool()) !== null;
  });
  afterAll(() => {
    for (const child of running) child.kill('SIGKILL');
  });

  it('the real engine: a sandboxed command answered through an approval, priced; SIGKILL resumes; SIGTERM drains', async () => {
    const outcome = await world(REAL, new Set(['A', 'B', 'C']), canSandbox);
    expect(outcome.failures).toEqual([]);
    expect(logs.join('\n')).not.toContain(CANARY);
  }, 300_000);

  it('negative control: without the sessions module the local app has no agent', async () => {
    const outcome = await world({ script: CHILD, args: ['--without', 'sessions'] }, new Set(['A']), canSandbox);
    expect(outcome.failures.join('\n')).toMatch(/flow stopped: POST \/v1\/code\/projects\/[^/]+\/sessions: 404/);
  }, 120_000);

  it('mutant: resuming every open run is caught (the killed turn makes its call again; the paused one asks again)', async () => {
    const outcome = await world({ script: CHILD, args: ['--mutant', 'resumeAll'] }, new Set(['B', 'C']), canSandbox);
    const text = outcome.failures.join('\n');
    expect(text).toMatch(/B: vendor rounds \[0,1,1\]/);
    expect(text).toMatch(/C: (ran-c\.txt is c1c2|the next launch asked)/);
  }, 240_000);

  it('mutant: a bypassed prompt is caught (no approval filed, the command ran unasked)', async () => {
    const outcome = await world({ script: CHILD, args: ['--mutant', 'approvalBypass'] }, new Set(['A']), canSandbox);
    expect(outcome.failures).toContain('A: no prompt was filed as an approval');
  }, 120_000);

  it('LOCAL_SANDBOX=off: the same command runs directly (the sandbox check is not vacuous)', async () => {
    const outcome = await world({ script: MAIN, args: [], env: { LOCAL_SANDBOX: 'off' } }, new Set(['A']), false);
    expect(outcome.failures).toEqual([]);
  }, 120_000);
});
