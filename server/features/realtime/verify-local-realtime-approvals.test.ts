/**
 * L.4 (part 2) proof: realtime, approvals and notifications in the REAL local engine (server/main.ts
 * SQLite, the environment the desktop app gives it), each its own Node process:
 *
 *  - a client connects over loopback with the launch token, and is refused without it (or with a wrong one);
 *  - an approval is filed and answered by the one person, and the answer's event arrives on the socket;
 *  - the in-app notification it made is listed and marked read;
 *  - an approval answered once cannot be answered again;
 *  - a relaunch on the same app folder keeps an unanswered approval, and the person answers it then.
 *
 * Negative controls: no token is refused (socket 4401, HTTP 401); the same engine with the three modules taken out
 * of LOCAL_MODULES (./testing/engine-without.ts) fails the checks. Mutant: an approval that may be answered twice
 * (`decideOnce: false`, ../approvals/service.ts) is caught by the answered-once check.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
  approvalResource,
  type AppNotification,
  type ApprovalCreated,
  type ApprovalRequest,
  type CursorPage,
  type RealtimeServerFrame,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';
import { setApprovalRules } from '../approvals/service.ts';
import { CLOSE } from './hub.ts';
import { Client } from './testing/client.ts';

const SERVER_ROOT = join(import.meta.dirname, '..', '..');
const MAIN = join(SERVER_ROOT, 'main.ts');
const WITHOUT = join(import.meta.dirname, 'testing', 'engine-without.ts');
const BOOT_MS = 60_000;

/** The environment the desktop app gives the engine (src-tauri/src/engine.rs), a new launch token each launch. */
function launcherEnv(dir: string, token: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env['PATH'],
    HOME: dir,
    HOST: '127.0.0.1',
    PORT: '0',
    LOCAL_TOKEN: token,
    DATABASE_URL: `sqlite:${join(dir, 'cuck.db')}`,
    PROJECTS_ROOT: join(dir, 'projects'),
    NODE_ENV: 'production',
    MIGRATE_ON_START: 'true',
    LOG_LEVEL: 'silent',
    LAN_PORT: '0',
    LOCAL_VAULT_STORE: 'file',
  };
}

interface Engine {
  readonly port: number;
  readonly token: string;
  stop(): Promise<void>;
}

const running = new Set<Engine>();

/** Starts `script` as the app starts the engine, and waits for its `engine-ready port=` line. */
function launch(script: string, args: readonly string[], dir: string): Promise<Engine> {
  const token = randomBytes(32).toString('hex');
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [script, ...args], {
      env: launcherEnv(dir, token),
      cwd: SERVER_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`no engine-ready line within ${String(BOOT_MS)} ms: ${err.slice(-2000)}`));
    }, BOOT_MS);
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
    child.once('exit', (code) => {
      clearTimeout(timer);
      fail(new Error(`the engine exited (${String(code)}) before it was ready: ${err.slice(-2000)}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match === null) return;
      clearTimeout(timer);
      child.removeAllListeners('exit');
      const exited = new Promise<void>((resolve) =>
        child.once('exit', () => {
          resolve();
        }),
      );
      const engine: Engine = {
        port: Number(match[1]),
        token,
        async stop() {
          running.delete(engine);
          if (child.exitCode === null) child.kill('SIGTERM');
          await exited;
        },
      };
      running.add(engine);
      done(engine);
    });
  });
}

/** One HTTP call, the way both the engine and the in-process server are asked. */
type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; body: unknown }>;

const callOf =
  (engine: Engine, token: string | null = engine.token): Call =>
  async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${String(engine.port)}${path}`, {
      method,
      headers: {
        ...(token === null ? {} : { authorization: `Bearer ${token}` }),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
  };

const socketUrl = (engine: Engine) => `ws://127.0.0.1:${String(engine.port)}/v1/realtime`;

/** A client past `ready`, or the close code it was refused with. */
async function hello(engine: Engine, token: string | null): Promise<Client | { refused: number }> {
  const client = await Client.open(socketUrl(engine));
  client.send({ kind: 'hello', token, cursor: null });
  const first = await Promise.race([
    client
      .take((f) => f.kind === 'ready', 'ready')
      .then(
        () => 'ready' as const,
        () => -1,
      ),
    client.closed.then((closed) => closed.code),
  ]);
  if (first === 'ready') return client;
  return { refused: first };
}

const AGENT = { kind: 'agent', id: 'local-agent', name: 'Your agent', ownerId: LOCAL_USER_ID };

async function fileApproval(call: Call, title: string): Promise<ApprovalRequest> {
  const filed = await call('POST', '/v1/approvals', {
    tool: 'shell.run',
    title,
    args: { command: 'pnpm db:migrate' },
    preview: { kind: 'command', data: {} },
    // Medium: the built-in default policy asks for it (low risk would run unasked).
    risk: 'medium',
    source: 'agent',
    requester: AGENT,
  });
  expect(filed.status, JSON.stringify(filed.body)).toBe(200);
  return (filed.body as ApprovalCreated).approval;
}

const answer = (call: Call, approval: ApprovalRequest, actionId: 'approve' | 'reject') =>
  call('POST', `/v1/approvals/${approval.id}/decision`, { actionId, argsHash: approval.argsHash });

/**
 * The answered-once check: approved, then a second answer (reject) must be refused with a conflict and the first
 * answer must stand. True when the rule held.
 */
async function answeredOnce(call: Call, approval: ApprovalRequest): Promise<boolean> {
  const first = await answer(call, approval, 'approve');
  if (first.status !== 200) return false;
  const second = await answer(call, approval, 'reject');
  const after = (await call('GET', `/v1/approvals/${approval.id}`)).body as ApprovalRequest;
  return second.status === 409 && after.status === 'approved' && after.decision?.effect === 'approve';
}

const isChange = (resource: string) => (frame: RealtimeServerFrame) =>
  frame.kind === 'event' && frame.event.type === 'resource.changed' && frame.event.resource === resource;

const dirs: string[] = [];
afterEach(async () => {
  for (const engine of [...running]) await engine.stop();
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
const scratch = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'local-realtime-approvals-'));
  dirs.push(dir);
  return dir;
};

describe('L.4: realtime, approvals and notifications in the real local engine', () => {
  it('connects with the launch token (refused without), an answer arrives on the socket, notifications read, relaunch keeps the unanswered', async () => {
    const dir = await scratch();
    const engine = await launch(MAIN, [], dir);
    const call = callOf(engine);

    // Negative control: no token, a wrong token.
    expect(await hello(engine, null)).toEqual({ refused: CLOSE.unauthorized });
    expect(await hello(engine, randomBytes(32).toString('hex'))).toEqual({ refused: CLOSE.unauthorized });
    expect((await callOf(engine, null)('GET', '/v1/approvals?limit=5')).status).toBe(401);

    const client = await hello(engine, engine.token);
    if (!(client instanceof Client)) throw new Error(`refused with ${String(client.refused)}`);

    const approval = await fileApproval(call, 'Run the migration');
    expect(approval).toMatchObject({ status: 'pending', assignee: { kind: 'user', id: LOCAL_USER_ID } });

    // The in-app notification it made, listed and marked read.
    const page = (await call('GET', '/v1/notifications?limit=20')).body as CursorPage<AppNotification>;
    const card = page.data.find((n) => n.subject?.id === approval.id);
    expect(card).toMatchObject({ kind: 'review', readAt: null, title: 'Your agent asks for your approval' });
    const marked = await call('POST', '/v1/notifications/read', { ids: [card?.id] });
    expect(marked).toEqual({ status: 200, body: { unreadCount: 0 } });
    const reread = (await call('GET', '/v1/notifications?limit=20')).body as CursorPage<AppNotification>;
    expect(reread.data.find((n) => n.id === card?.id)?.readAt).not.toBeNull();

    // The answer, and its event on the socket.
    client.frames.length = 0;
    expect(await answeredOnce(call, approval)).toBe(true);
    await client.take(isChange(approvalResource(approval.id)), 'the answer event');
    client.close();

    // Relaunch on the same app folder: the unanswered one is still there, and is answered then.
    const waiting = await fileApproval(call, 'Deploy to staging');
    await engine.stop();
    const again = await launch(MAIN, [], dir);
    const callAgain = callOf(again);
    expect(await hello(again, engine.token)).toEqual({ refused: CLOSE.unauthorized });
    const pending = (await callAgain('GET', '/v1/approvals?limit=50&state=pending'))
      .body as CursorPage<ApprovalRequest>;
    expect(pending.data.map((a) => a.id)).toContain(waiting.id);
    expect(pending.data.map((a) => a.id)).not.toContain(approval.id);
    const live = await hello(again, again.token);
    if (!(live instanceof Client)) throw new Error(`refused with ${String(live.refused)}`);
    live.frames.length = 0;
    expect((await answer(callAgain, waiting, 'approve')).status).toBe(200);
    await live.take(isChange(approvalResource(waiting.id)), 'the answer event after the relaunch');
    live.close();
    await again.stop();
  }, 180_000);

  it('negative control: with the three modules out of LOCAL_MODULES, the checks fail', async () => {
    const dir = await scratch();
    const engine = await launch(WITHOUT, ['realtime,notifications,approvals'], dir);
    const call = callOf(engine);
    expect((await call('POST', '/v1/approvals', { title: 'x' })).status).toBe(404);
    expect((await call('GET', '/v1/notifications?limit=5')).status).toBe(404);
    // No socket: the upgrade is refused, or nothing ever answers the hello.
    const socket = await Promise.race([
      Client.open(socketUrl(engine)).then(
        async (client) => {
          client.send({ kind: 'hello', token: engine.token, cursor: null });
          const ready = await client
            .take((f) => f.kind === 'ready', 'ready')
            .then(() => true)
            .catch(() => false);
          client.close();
          return ready;
        },
        () => false,
      ),
      new Promise<boolean>((resolve) =>
        setTimeout(() => {
          resolve(false);
        }, 5_000),
      ),
    ]);
    expect(socket).toBe(false);
    await engine.stop();
  }, 120_000);
});

describe('L.4 mutant: an approval answered twice is caught', () => {
  let t: TestServer | undefined;
  afterAll(async () => t?.close());

  it('the answered-once check holds on the real rule and fails on the mutant', async () => {
    const token = randomBytes(24).toString('hex');
    t = await testServer({ LOCAL_TOKEN: token });
    const server = t;
    const call: Call = async (method, path, body) => {
      const res = await server.request(method, path, { token, ...(body === undefined ? {} : { body }) });
      return { status: res.statusCode, body: res.body === '' ? null : res.json<unknown>() };
    };
    expect(await answeredOnce(call, await fileApproval(call, 'real rule'))).toBe(true);
    setApprovalRules(server.built.services, { decideOnce: false });
    expect(await answeredOnce(call, await fileApproval(call, 'mutant'))).toBe(false);
    setApprovalRules(server.built.services, null);
  });
});
