/**
 * The world of verify-app-link-hub-tools: the REAL local server (./testing harness, every module), linked to the
 * stand-in hub speaking 2.3 (./testing/hub-tools-hub.ts in front of ./testing/transfers-hub.ts), a project whose
 * sessions run on Claude Code as a signed-in account through the scripted stand-in `claude`
 * (../engines/testing/stand-in-claude.ts), and the helpers that drive a turn and read its cards.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AiAccount, AppLinkStatus, CodeSession, StreamEvent } from '../../../src/api/contract/index.ts';
import { personPressHeaders } from '../../core/auth/person-press.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID } from '../auth/local.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { standInBinary, standInSignIn } from '../engines/testing/stand-ins.ts';
import { LOCAL_MODULES } from '../index.ts';
import { hubCallHeaders } from './hub-calls.ts';
import { appLinkSeams } from './seams.ts';
import { HubToolsHub } from './testing/hub-tools-hub.ts';
import { StandInHub } from './testing/stand-in-hub.ts';
import { TransfersHub } from './testing/transfers-hub.ts';
import { transferSeams } from './transfers/seams.ts';

export const TURN_MS = 60_000;

export interface Reply {
  readonly events: StreamEvent[];
  readonly done: Promise<void>;
}

export interface World {
  readonly t: TestServer;
  readonly base: string;
  readonly token: string;
  readonly hub: StandInHub;
  readonly tools: HubToolsHub;
  readonly transfers: TransfersHub;
  readonly project: string;
  readonly scratch: string;
}

export async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 20_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

/**
 * A request to the app as its own window sends it: the launch token AND the person's press key
 * (../../core/auth/person-press.ts). `asScript` leaves the press key out: what a session's Bash holding the token sends.
 */
export async function api(
  w: Pick<World, 'base' | 'token'>,
  method: string,
  url: string,
  body?: unknown,
  asScript = false,
) {
  const response = await fetch(`${w.base}${url}`, {
    method,
    headers: {
      authorization: `Bearer ${w.token}`,
      ...(asScript ? {} : personPressHeaders()),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
}

export async function ok<T>(w: Pick<World, 'base' | 'token'>, method: string, url: string, body?: unknown): Promise<T> {
  const answer = await api(w, method, url, body);
  if (answer.status !== 200)
    throw new Error(`${method} ${url}: ${String(answer.status)} ${JSON.stringify(answer.body)}`);
  return answer.body as T;
}

/** A scripted build writing `dist/` (no real toolchain, no network). */
export function scriptedBuild(): void {
  Object.assign(transferSeams, {
    build: async ({ dir }: { dir: string }) => {
      const out = path.join(dir, 'dist');
      await mkdir(path.join(out, 'assets'), { recursive: true });
      await writeFile(
        path.join(out, 'index.html'),
        '<!doctype html><title>Demo</title><script src="/assets/app.js"></script>',
      );
      await writeFile(path.join(out, 'assets', 'app.js'), 'console.log("demo");\n');
      return { outDir: out };
    },
  });
}

export async function startWorld(capabilities: StandInHub['capabilities']): Promise<World> {
  const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), 'verify-hub-tools-')));
  appLinkSeams.reconnectDelayMs = () => 40;
  const hub = new StandInHub({ apiVersion: '2.3', heartbeatMs: 150, capabilities });
  await hub.start();
  const transfers = new TransfersHub(hub, path.join(scratch, 'hub'));
  const tools = new HubToolsHub(hub, transfers, path.join(scratch, 'hub'));
  const bin = path.join(scratch, 'bin');
  await mkdir(bin, { recursive: true });
  const claude = await standInBinary(bin, 'claude');
  const token = randomBytes(32).toString('hex');
  const t = await testServer(
    {
      LOCAL_TOKEN: token,
      PROJECTS_ROOT: path.join(scratch, 'projects'),
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      WORKER_GATEWAY_PORT: '0',
      LAN_BIND: '127.0.0.1',
      LOCAL_SANDBOX: 'off',
      CLAUDE_CODE_BINARY: claude,
      MEMORY_LEARN_QUIET_MS: '600000',
    },
    LOCAL_MODULES,
  );
  await t.built.app.listen({ host: '127.0.0.1', port: 0 });
  const bound = t.built.app.server.address();
  if (typeof bound !== 'object' || bound === null) throw new Error('the app did not listen');
  const w = { base: `http://127.0.0.1:${String(bound.port)}`, token };
  const account = await ok<AiAccount>(w, 'POST', '/v1/ai-accounts', {
    label: 'acct-X',
    kind: 'claude-subscription',
    vendor: 'anthropic',
    scope: 'person',
  });
  const folder = (await ensureAccountFolders(enginesRoot(t.built.services), LOCAL_ORG_ID, account.id)).config;
  await standInSignIn(folder, 'acct-X', ['sk', 'ant', 'oat01', randomBytes(16).toString('hex')].join('-'));
  const project = (
    await ok<{ id: string }>(w, 'POST', '/v1/code/projects', { name: 'Demo', source: { kind: 'empty' } })
  ).id;
  await ok(w, 'PUT', `/v1/ai-claude-accounts/${project}`, { accountId: account.id });
  await ok(w, 'POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
  await until('connected', async () => (await ok<AppLinkStatus>(w, 'GET', '/v1/app-link')).state === 'connected');
  return { t, ...w, hub, tools, transfers, project, scratch };
}

/**
 * A session on Claude Code, as the person makes one (runs-on): since 2026-11-24 a project's Claude account no longer
 * makes its sessions Claude Code by default, and without this the turn went to this app's own agent ("No account can
 * pay for this work") and H1–H5 failed.
 */
export async function newSession(w: World): Promise<string> {
  const { id } = await ok<CodeSession>(w, 'POST', `/v1/code/projects/${w.project}/sessions`, { toolHost: 'server' });
  await ok(w, 'PATCH', `/v1/code/sessions/${id}/runs-on`, { peer: null, claudeCode: true });
  return id;
}

/** Bypass is granted only to the hub's own calls (P.18), so the test sets it as the hub would. */
export async function setBypass(w: World, session: string): Promise<void> {
  const answer = await w.t.built.app.inject({
    method: 'PATCH',
    url: `/v1/code/sessions/${session}`,
    headers: { authorization: `Bearer ${w.token}`, host: '127.0.0.1', ...hubCallHeaders() },
    payload: { permissionMode: 'bypass' },
  });
  if (answer.statusCode !== 200) throw new Error(`bypass: ${String(answer.statusCode)} ${answer.body}`);
}

export function send(w: World, sessionId: string, content: string): Reply {
  const runKey = `run-${randomBytes(6).toString('hex')}`;
  const events: StreamEvent[] = [];
  const done = (async () => {
    const response = await fetch(`${w.base}/v1/code/sessions/${sessionId}/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${w.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
    });
    if (response.body === null) throw new Error(`send: ${String(response.status)}`);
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
  })();
  return { events, done };
}

/** A turn started the way the hub starts one (its own calls carry Bypass, P.18), read whole. */
export async function sendAsHub(w: World, sessionId: string, content: string): Promise<Reply> {
  const runKey = `run-${randomBytes(6).toString('hex')}`;
  const response = await w.t.built.app.inject({
    method: 'POST',
    url: `/v1/code/sessions/${sessionId}/messages`,
    headers: { authorization: `Bearer ${w.token}`, host: '127.0.0.1', ...hubCallHeaders() },
    payload: { clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content },
  });
  const events = response.body
    .split('\n')
    .filter((line) => line.startsWith('data: '))
    .map((line) => JSON.parse(line.slice(6)) as StreamEvent);
  return { events, done: Promise.resolve() };
}

export async function finish(reply: Reply): Promise<Reply> {
  await Promise.race([
    reply.done,
    new Promise((_, fail) => {
      setTimeout(() => {
        fail(new Error('the reply did not end'));
      }, TURN_MS).unref();
    }),
  ]);
  return reply;
}

export const textOf = (reply: Reply): string =>
  reply.events.flatMap((event) => (event.type === 'message.delta' ? [event.delta] : [])).join('');

/** The parts of a kind the reply showed (the last version of each id). */
export function partsOf(reply: Reply, type: string): unknown[] {
  const byId = new Map<string, unknown>();
  for (const event of reply.events) {
    if (event.type !== 'message.part' || event.part.type !== type) continue;
    const id = (event.part as { readonly id?: unknown }).id;
    byId.set(typeof id === 'string' ? id : String(byId.size), event.part);
  }
  return [...byId.values()];
}

/** Waits for a pending permission card on `reply` and answers it. */
export async function answerCard(w: World, reply: Reply, session: string, decision: 'allow_once' | 'deny') {
  for (let i = 0; i < 600; i += 1) {
    for (const event of reply.events)
      if (
        event.type === 'message.part' &&
        event.part.type === 'permission_request' &&
        event.part.status === 'pending'
      ) {
        await ok(w, 'POST', `/v1/code/sessions/${session}/permissions/${event.part.id}`, { decision });
        return event.part.tool;
      }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('no card was shown');
}

/** The check must fail (the mutant is caught). */
export async function caught(check: () => Promise<void>): Promise<boolean> {
  try {
    await check();
  } catch {
    return true;
  }
  return false;
}
