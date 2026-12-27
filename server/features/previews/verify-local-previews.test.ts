/**
 * L.7 part 1 proof (cc182): previews, forks, the coordination room and cost reports in the REAL local app
 * (server/main.ts, MODE=local, a fresh SQLite app folder with its app secret in a 0600 vault file, the environment
 * the desktop app gives it), each launch its own Node process, a stand-in vendor behind the environment's key:
 *
 *   preview    a live preview proxies to the project's dev server on this machine; a published build is served from
 *              its capability URL; both at their OWN origin (a sandbox CSP with no `allow-same-origin`, no session
 *              read), with no launch token on the request
 *   share      a public page's share link opens; the capability URL one launch issued still opens after a relaunch
 *              (signed with the app secret from the vault, not a per-launch one)
 *   fork       a session with a finished turn (a real turn through the stand-in vendor) is forked; the fork's
 *              lineage names its source
 *   room       each project has its own coordination room: a post in one is not in the other's
 *   costs      the cost report counts a session's fleet minutes (rows in the kept fleet-minute history,
 *              server/core/fleet-minutes.ts) beside its dollars, in dollars at the app's own rate
 *
 * Negative control: the same engine without previews, forks, coordination and cost-reports fails every flow (404s).
 * Mutant (./testing/local-previews-child.ts): a published page served without its sandbox CSP is caught.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import type {
  CodeSession,
  CodeSessionFork,
  CodeSessionLineage,
  CostReport,
  PreviewOpen,
  PublishedPage,
  RoomView,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { startStandInVendor, type StandInVendor } from '../../../tests/e2e/code.agent-real.vendor.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';

const SERVER_ROOT = join(import.meta.dirname, '..', '..');
const MAIN = join(SERVER_ROOT, 'main.ts');
const CHILD = join(import.meta.dirname, 'testing', 'local-previews-child.ts');
const BOOT_MS = 60_000;
const WAIT_MS = 60_000;
/** One request: a hang is a failure of its flow, never the whole run's timeout. */
const CALL_MS = 20_000;
const PAGE = '<!doctype html><html><head><title>Hello</title></head><body><h1>published</h1></body></html>';

interface Launcher {
  readonly script: string;
  readonly args: readonly string[];
}
const REAL: Launcher = { script: MAIN, args: [] };
const WITHOUT: Launcher = { script: CHILD, args: ['--without', 'previews,forks,coordination,cost-reports'] };
const SAME_ORIGIN: Launcher = { script: CHILD, args: ['--mutant', 'sameOrigin'] };

interface Engine {
  readonly port: number;
  readonly token: string;
  readonly child: ChildProcess;
  readonly exited: Promise<number | string | null>;
}

const running = new Set<ChildProcess>();

function launch(launcher: Launcher, dir: string, vendor: StandInVendor): Promise<Engine> {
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
        LAN_PREVIEW_PORT: '0',
        WORKER_GATEWAY_PORT: '0',
        LOCAL_VAULT_STORE: 'file',
        LOCAL_SANDBOX: 'off',
        OPENAI_API_KEY: `sk-local-previews-${randomBytes(8).toString('hex')}`,
        OPENAI_BASE_URL: vendor.baseUrl,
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
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
      trace(chunk.toString('utf8').trimEnd());
    });
    void exited.then(() => {
      clearTimeout(timer);
      fail(new Error(`the engine exited before it was ready: ${err.slice(-2000)}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (line.includes('"level":50') || line.includes('"level":40')) trace(line.slice(0, 2000));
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

class Refused extends Error {}

const trace = (line: string): void => {
  const file = process.env['VERIFY_LOCAL_PREVIEWS_TRACE'];
  if (file !== undefined) appendFileSync(file, `${line}\n`);
};

async function call<T>(engine: Engine, method: string, path: string, body?: unknown): Promise<T> {
  trace(`  ${method} ${path}`);
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${engine.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(CALL_MS),
  });
  const text = await response.text();
  if (response.status !== 200) throw new Refused(`${method} ${path}: ${String(response.status)} ${text.slice(0, 300)}`);
  return (text === '' ? null : JSON.parse(text)) as T;
}

/** A request the way a browser tab at the preview's origin sends it: no launch token, no session. */
async function anonymous(engine: Engine, path: string) {
  trace(`  anonymous GET ${path}`);
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}${path}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(CALL_MS),
  });
  return { status: response.status, headers: response.headers, text: await response.text() };
}

/** Whether a response's CSP makes its page an opaque origin (sandbox, never allow-same-origin). */
const opaque = (csp: string | null): boolean =>
  csp !== null && /^sandbox\b/.test(csp) && !csp.includes('allow-same-origin');

/**
 * The project's folder: wherever the app put it under PROJECTS_ROOT. Folders are readable since L.14
 * (server/features/project-folders/names.ts): the project's own name, so a project named `name` (a safe folder name,
 * as every project here is) lives in a folder of that name.
 */
function folderOf(root: string, name: string, depth = 5): string | null {
  if (!existsSync(root) || depth < 0) return null;
  for (const entry of readdirSync(root)) {
    const full = join(root, entry);
    if (!statSync(full).isDirectory() || entry.startsWith('.')) continue;
    if (entry === name) return full;
    const found = folderOf(full, name, depth - 1);
    if (found !== null) return found;
  }
  return null;
}

/** Runs one reply to its end (the stand-in vendor answers in text). */
async function reply(engine: Engine, sessionId: string, content: string): Promise<void> {
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}/v1/code/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${engine.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ clientMessageId: `${content}-q`, assistantClientMessageId: content, content }),
    signal: AbortSignal.timeout(WAIT_MS),
  });
  if (response.status !== 200 || response.body === null) throw new Refused(`send: ${String(response.status)}`);
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let newline = buffer.indexOf('\n'); newline >= 0; newline = buffer.indexOf('\n')) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (!line.startsWith('data: ')) continue;
      const event = JSON.parse(line.slice(6)) as StreamEvent;
      if (event.type === 'message.error') throw new Refused(`the reply failed: ${JSON.stringify(event).slice(0, 300)}`);
    }
  }
}

/** A dev server on this machine (what the live preview proxies to). */
async function devServer(): Promise<{ readonly server: Server; readonly port: number }> {
  const server = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><p>live ${request.url ?? ''}</p>`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: (server.address() as AddressInfo).port };
}

interface Outcome {
  readonly failures: string[];
}

/** One world: a fresh app folder, every flow, a relaunch, and what each found wrong. */
async function world(launcher: Launcher): Promise<Outcome> {
  const failures: string[] = [];
  const check = (ok: boolean, what: string): void => {
    if (!ok) failures.push(what);
  };
  const dir = await mkdtemp(join(tmpdir(), 'local-previews-'));
  const vendor = await startStandInVendor(() => ({ text: 'done' }));
  const dev = await devServer();
  const engines: Engine[] = [];
  const flow = async (name: string, run: () => Promise<void>): Promise<void> => {
    trace(`${launcher.args.join(' ')} ${name}`);
    try {
      await run();
    } catch (error) {
      failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  try {
    let engine = await launch(launcher, dir, vendor);
    engines.push(engine);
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
      name: 'Previews',
      source: { kind: 'empty' },
    });
    const other = await call<{ id: string }>(engine, 'POST', '/v1/code/projects', {
      name: 'Other',
      source: { kind: 'empty' },
    });
    let capUrl = '';

    // ── preview: the live preview and a published build, each at its own origin ───────────────────────────────
    await flow('preview', async () => {
      await call(engine, 'PUT', `/v1/projects/${project.id}/previews/live`, { port: dev.port, command: null });
      const live = await call<PreviewOpen>(engine, 'POST', `/v1/projects/${project.id}/previews/live/open`);
      const answer = await anonymous(engine, `${live.url}hello?x=1`);
      check(
        answer.status === 200 && answer.text.includes('live /hello?x=1'),
        `live preview answered ${String(answer.status)}`,
      );
      check(opaque(answer.headers.get('content-security-policy')), 'live preview: not an opaque origin');
      // The build lands in the project folder on disk (as a build tool writes it; the Code tab's file write is not
      // what is under test here).
      const folder = folderOf(join(dir, 'projects'), 'Previews');
      if (folder === null) throw new Error('the project has no folder under PROJECTS_ROOT');
      mkdirSync(join(folder, 'dist'), { recursive: true });
      writeFileSync(join(folder, 'dist', 'index.html'), PAGE);
      const page = await call<PublishedPage>(engine, 'POST', `/v1/projects/${project.id}/previews/builds`, {
        pageId: null,
        dir: 'dist',
        name: 'Hello',
        note: null,
      });
      check(page.currentVersion === 1, `published version ${String(page.currentVersion)}`);
      const opened = await call<PreviewOpen>(engine, 'POST', `/v1/previews/pages/${page.id}/open`);
      const served = await anonymous(engine, opened.url);
      check(
        served.status === 200 && served.text.includes('<h1>published</h1>'),
        `build answered ${String(served.status)}`,
      );
      check(opaque(served.headers.get('content-security-policy')), 'published build: not an opaque origin');
      capUrl = opened.url;

      // ── share: a public page's link opens for anyone; it is still the same page after a relaunch ────────────
      const privately = await anonymous(engine, `/p/${page.id}/`);
      check(privately.status === 403, `a private page's link answered ${String(privately.status)}`);
      await call(engine, 'PUT', '/v1/previews/shares', {
        target: { kind: 'page', pageId: page.id },
        mode: 'public',
        people: [],
        password: null,
      });
      const shared = await anonymous(engine, `/p/${page.id}/`);
      check(
        shared.status === 303 && (shared.headers.get('location') ?? '').startsWith(`/p/${page.id}/c/`),
        'share link',
      );
    });

    // ── fork: a session with a finished turn, forked ───────────────────────────────────────────────────────────
    let sourceId = '';
    await flow('fork', async () => {
      const session = await call<CodeSession>(engine, 'POST', `/v1/code/projects/${project.id}/sessions`, {
        toolHost: 'server',
        permissionMode: 'ask',
      });
      sourceId = session.id;
      await reply(engine, session.id, 'say done');
      const db = new DatabaseSync(join(dir, 'cuck.db'), { readOnly: true });
      const turn = db.prepare('select id from agent_turns where session_id = ? order by started_at').get(session.id) as
        { id: string } | undefined;
      db.close();
      if (turn === undefined) throw new Error('the reply left no turn');
      const fork = await call<CodeSessionFork>(engine, 'POST', `/v1/code/sessions/${session.id}/forks`, {
        turnId: turn.id,
        stepIndex: null,
      });
      check(fork.sessionId !== session.id, 'the fork is its own session');
      const lineage = await call<CodeSessionLineage>(engine, 'GET', `/v1/code/sessions/${fork.sessionId}/lineage`);
      check(JSON.stringify(lineage).includes(session.id), 'the fork does not name its source');
    });

    // ── room: one coordination room per project ────────────────────────────────────────────────────────────────
    await flow('room', async () => {
      const text = `building ${randomUUID()}`;
      await call(engine, 'POST', `/v1/code/projects/${project.id}/room/posts`, {
        scope: 'project',
        kind: 'text',
        text,
      });
      const mine = await call<RoomView>(engine, 'GET', `/v1/code/projects/${project.id}/room`);
      const theirs = await call<RoomView>(engine, 'GET', `/v1/code/projects/${other.id}/room`);
      check(
        mine.posts.some((post) => post.text === text),
        'the post is not in its project room',
      );
      check(!theirs.posts.some((post) => post.text === text), 'the post leaked into another project room');
    });

    // ── relaunch: the same app folder, a new launch token; the capability URL from before still opens ─────────────
    await stop(engine);
    engine = await launch(launcher, dir, vendor);
    engines.push(engine);
    await flow('relaunch', async () => {
      if (capUrl === '') throw new Error('no capability URL from the first launch');
      const again = await anonymous(engine, capUrl);
      check(
        again.status === 200 && again.text.includes('<h1>published</h1>'),
        `after a relaunch: ${String(again.status)}`,
      );
    });

    // ── costs: the session's fleet minutes beside its dollars, at the app's own rate ───────────────────────────
    await flow('costs', async () => {
      if (sourceId === '') throw new Error('no session to cost');
      const now = Date.now();
      const db = new DatabaseSync(join(dir, 'cuck.db'));
      db.exec('pragma busy_timeout = 5000');
      db.prepare(
        `insert into fleet_job_runs (id, machine_id, job_id, org_id, project_id, session_id, label, admitted_at, seen_at, ended_at)
         values (?, 'this-machine', 'job-1', ?, ?, ?, 'build', ?, ?, ?)`,
      ).run(
        randomUUID(),
        LOCAL_ORG_ID,
        project.id,
        sourceId,
        new Date(now - 30 * 60_000).toISOString(),
        new Date(now).toISOString(),
        new Date(now).toISOString(),
      );
      db.prepare(
        `insert into compute_quotas (scope_kind, scope_id, org_id, machine_rate_usd_per_hour, set_at)
         values ('org', ?, ?, 2, ?)`,
      ).run(LOCAL_ORG_ID, LOCAL_ORG_ID, new Date(now).toISOString());
      db.close();
      const report = await call<CostReport>(engine, 'GET', '/v1/governance/costs');
      const feature = report.features.find((row) => row.sessions.some((session) => session.sessionId === sourceId));
      check(feature !== undefined, 'the session is in no feature of the report');
      check(Math.abs((feature?.machineMinutes ?? 0) - 30) < 0.2, `machine minutes ${String(feature?.machineMinutes)}`);
      check(report.machineRateUsdPerHour === 2, `rate ${String(report.machineRateUsdPerHour)}`);
      check(Math.abs((feature?.machineCostUsd ?? 0) - 1) < 0.01, `machine dollars ${String(feature?.machineCostUsd)}`);
    });
  } catch (error) {
    failures.push(`world stopped: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    for (const engine of engines) await stop(engine);
    await vendor.close();
    await new Promise((resolve) => dev.server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
  return { failures };
}

describe('verify-local-previews (L.7 part 1: previews, forks, rooms and cost reports in the real local app)', () => {
  afterAll(() => {
    for (const child of running) child.kill('SIGKILL');
  });

  it('the real engine: previews at their own origin, a share across a relaunch, a fork, rooms, fleet minutes', async () => {
    const outcome = await world(REAL);
    expect(outcome.failures).toEqual([]);
  }, 240_000);

  it('negative control: without the modules every flow fails', async () => {
    const outcome = await world(WITHOUT);
    for (const name of ['preview', 'fork', 'room', 'relaunch', 'costs'])
      expect(
        outcome.failures.some((failure) => failure.startsWith(`${name}:`)),
        `${name} should fail: ${outcome.failures.join('\n')}`,
      ).toBe(true);
  }, 240_000);

  it('mutant: a published page served without its sandbox CSP is caught', async () => {
    const outcome = await world(SAME_ORIGIN);
    expect(outcome.failures).toContain('published build: not an opaque origin');
  }, 240_000);
});
