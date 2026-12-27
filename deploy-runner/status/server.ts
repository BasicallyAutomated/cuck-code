/**
 * The runner's status page (DESIGN.md § When the owner is away): served on the LAN by the runner itself, with its
 * OWN sign-in (an authenticator code per configured user), never the app's, because the hub may be what is down.
 *
 *   GET  /login, POST /login, POST /logout
 *   GET  /                              the page (signed in)
 *   GET  /api/state                     targets, recent jobs per target, recent actions
 *   GET  /api/jobs/:id?after=<seq>      a job's steps and log lines after <seq>
 *   POST /api/jobs/:id/rollback         Roll back      (x-csrf; `{ mode: 'restore' | 'image' }` for a deploy that cannot
 *                                                       be undone and went live: only a person chooses that, here)
 *   POST /api/jobs/:id/retry            Retry          (x-csrf)
 *   POST /api/targets/:id/restart       Restart        (x-csrf)
 *
 * Sessions: 32 random bytes in an HttpOnly, SameSite=Strict cookie, held in memory for 12 hours (a restarted runner
 * signs everyone out). A code is accepted once (the last accepted step is kept per user in the journal), five wrong
 * tries from one address or for one user lock that key for five minutes. Every sign-in, refusal and action is written
 * to the journal's action log, from which it is copied into the app's audit once the hub answers.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { DeployExecutor } from '../src/executor.ts';
import type { Journal } from '../src/journal.ts';
import { Refusal } from '../src/types.ts';
import { signInPage, statusPage } from './page.ts';
import { codeStepKey, verifyTotp } from './totp.ts';

export interface StatusUserSecret {
  readonly name: string;
  readonly secret: Buffer;
}

export interface StatusOptions {
  readonly runnerId: string;
  readonly executor: DeployExecutor;
  readonly journal: Journal;
  readonly users: readonly StatusUserSecret[];
  readonly secureCookie: boolean;
  readonly now?: () => number;
}

const SESSION_MS = 12 * 60 * 60_000;
const LOCK_MS = 5 * 60_000;
const MAX_TRIES = 5;
const JOB_ID = /^[0-9a-f-]{36}$/;
const TARGET = /^[a-z][a-z0-9-]{1,39}$/;

function readBody(request: IncomingMessage, cap = 64 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > cap) {
        request.destroy();
        reject(new Error('body too large'));
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', reject);
  });
}

function cookie(request: IncomingMessage, name: string): string | null {
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=');
  }
  return null;
}

export interface StatusSession {
  readonly user: string;
  readonly csrf: string;
  readonly expires: number;
}

/**
 * The page as a class so the self-deploy verify can weaken exactly one rule (`sessionOf`) and prove the sign-in is
 * what refuses a stranger.
 */
export class StatusServer {
  readonly server: Server;
  protected readonly sessions = new Map<string, StatusSession>();
  protected readonly cookieName: string;
  protected readonly clock: () => number;

  constructor(options: StatusOptions) {
    this.clock = options.now ?? (() => Date.now());
    this.cookieName = options.secureCookie ? '__Host-ccdeploy' : 'ccdeploy';
    this.server = buildServer(options, this);
  }

  /** The signed-in session the request's cookie names, or null. */
  sessionOf(request: IncomingMessage): StatusSession | null {
    const id = cookie(request, this.cookieName);
    if (id === null) return null;
    const session = this.sessions.get(id);
    if (session === undefined) return null;
    if (session.expires <= this.clock()) {
      this.sessions.delete(id);
      return null;
    }
    return session;
  }

  signIn(id: string, session: StatusSession): void {
    this.sessions.set(id, session);
  }

  signOut(request: IncomingMessage): void {
    const id = cookie(request, this.cookieName);
    if (id !== null) this.sessions.delete(id);
  }
}

export const createStatusServer = (options: StatusOptions): Server => new StatusServer(options).server;

function buildServer(options: StatusOptions, auth: StatusServer): Server {
  const { executor, journal } = options;
  const now = options.now ?? (() => Date.now());
  const tries = new Map<string, { count: number; until: number }>();
  const cookieName = options.secureCookie ? '__Host-ccdeploy' : 'ccdeploy';

  const locked = (key: string): boolean => {
    const entry = tries.get(key);
    return entry !== undefined && entry.count >= MAX_TRIES && entry.until > now();
  };
  const miss = (key: string): void => {
    const entry = tries.get(key);
    const fresh = entry === undefined || entry.until <= now();
    tries.set(key, { count: fresh ? 1 : entry.count + 1, until: now() + LOCK_MS });
  };

  const headers = (extra: Record<string, string> = {}, nonce = ''): Record<string, string> => ({
    'cache-control': 'no-store',
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'${nonce === '' ? '' : `; script-src 'nonce-${nonce}'`}`,
    ...extra,
  });

  const send = (response: ServerResponse, status: number, value: unknown): void => {
    response.writeHead(status, headers({ 'content-type': 'application/json' }));
    response.end(JSON.stringify(value));
  };

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const method = request.method ?? 'GET';
    const url = new URL(request.url ?? '/', 'http://status');
    const ip = request.socket.remoteAddress ?? 'unknown';

    if (url.pathname === '/login' && method === 'GET') {
      response.writeHead(200, headers({ 'content-type': 'text/html; charset=utf-8' }));
      response.end(signInPage(options.runnerId, null));
      return;
    }
    if (url.pathname === '/login' && method === 'POST') {
      const form = new URLSearchParams(await readBody(request));
      const name = (form.get('user') ?? '').trim().slice(0, 32);
      const code = (form.get('code') ?? '').trim();
      const refuse = (message: string, why: string): void => {
        journal.recordAction({
          actor: `status:${name || '?'}`,
          action: 'status.signin.refused',
          targetId: null,
          jobId: null,
          detail: `${why} from ${ip}`,
        });
        response.writeHead(401, headers({ 'content-type': 'text/html; charset=utf-8' }));
        response.end(signInPage(options.runnerId, message));
      };
      if (locked(`ip:${ip}`) || locked(`user:${name}`)) {
        refuse('Too many tries. Wait five minutes.', 'locked');
        return;
      }
      const user = options.users.find((u) => u.name === name);
      const lastKey = codeStepKey(name);
      const last = journal.getValue(lastKey);
      const step =
        user === undefined ? null : verifyTotp(user.secret, code, now(), last === null ? null : Number(last));
      if (user === undefined || step === null) {
        miss(`ip:${ip}`);
        miss(`user:${name}`);
        refuse('That name and code do not match.', 'wrong code');
        return;
      }
      journal.setValue(lastKey, String(step));
      tries.delete(`ip:${ip}`);
      tries.delete(`user:${name}`);
      const id = randomBytes(32).toString('base64url');
      auth.signIn(id, { user: user.name, csrf: randomBytes(24).toString('base64url'), expires: now() + SESSION_MS });
      journal.recordAction({
        actor: `status:${user.name}`,
        action: 'status.signin',
        targetId: null,
        jobId: null,
        detail: `from ${ip}`,
      });
      response.writeHead(
        303,
        headers({
          location: '/',
          'set-cookie': `${cookieName}=${id}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${String(SESSION_MS / 1000)}${options.secureCookie ? '; Secure' : ''}`,
        }),
      );
      response.end();
      return;
    }

    const session = auth.sessionOf(request);
    if (session === null) {
      if (url.pathname.startsWith('/api/')) {
        send(response, 401, { code: 'unauthenticated', message: 'sign in on this page first' });
      } else {
        response.writeHead(303, headers({ location: '/login' }));
        response.end();
      }
      return;
    }
    const actor = `status:${session.user}`;

    if (url.pathname === '/logout' && method === 'POST') {
      const form = new URLSearchParams(await readBody(request));
      if (form.get('csrf') === session.csrf) {
        auth.signOut(request);
        journal.recordAction({ actor, action: 'status.signout', targetId: null, jobId: null, detail: '' });
      }
      response.writeHead(
        303,
        headers({
          location: '/login',
          'set-cookie': `${cookieName}=; Path=/; Max-Age=0${options.secureCookie ? '; Secure' : ''}`,
        }),
      );
      response.end();
      return;
    }
    if (url.pathname === '/' && method === 'GET') {
      const nonce = randomBytes(16).toString('base64');
      response.writeHead(200, headers({ 'content-type': 'text/html; charset=utf-8' }, nonce));
      response.end(statusPage(options.runnerId, session.user, session.csrf, nonce));
      return;
    }
    if (url.pathname === '/api/state' && method === 'GET') {
      const targets = executor.targetViews();
      const jobs: Record<string, unknown> = {};
      for (const target of targets) {
        jobs[target.id] = executor
          .jobs(target.id, 10)
          .map((j) => ({ id: j.id, version: j.version, status: j.status, createdAt: j.createdAt }));
      }
      send(response, 200, { targets, jobs, actions: journal.recentActions(20), outOfOffice: executor.outOfOffice() });
      return;
    }
    const parts = url.pathname.split('/').filter((p) => p !== '');
    if (parts[0] !== 'api') {
      send(response, 404, { code: 'not_found', message: 'no such page' });
      return;
    }
    if (
      method === 'GET' &&
      parts[1] === 'jobs' &&
      parts[2] !== undefined &&
      JOB_ID.test(parts[2]) &&
      parts[3] === undefined
    ) {
      const after = Number(url.searchParams.get('after') ?? '0');
      const view = executor.view(parts[2], Number.isInteger(after) && after >= 0 ? after : 0);
      if (view === null) send(response, 404, { code: 'not_found', message: 'no such job' });
      else send(response, 200, view);
      return;
    }
    if (method !== 'POST') {
      send(response, 405, { code: 'method', message: 'method not allowed' });
      return;
    }
    if (request.headers['x-csrf'] !== session.csrf) {
      journal.recordAction({ actor, action: 'status.csrf.refused', targetId: null, jobId: null, detail: url.pathname });
      send(response, 403, { code: 'forbidden', message: 'missing or wrong page token' });
      return;
    }
    let body: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse((await readBody(request)) || '{}') as unknown;
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed))
        body = parsed as Record<string, unknown>;
    } catch {
      send(response, 400, { code: 'invalid', message: 'body is not JSON' });
      return;
    }
    try {
      if (parts[1] === 'jobs' && parts[2] !== undefined && JOB_ID.test(parts[2])) {
        if (parts[3] === 'rollback') {
          const why = typeof body['why'] === 'string' ? body['why'].slice(0, 300) : 'from the status page';
          const mode = body['mode'];
          if (mode !== undefined && mode !== 'restore' && mode !== 'image') {
            send(response, 400, { code: 'invalid', message: "mode: 'restore' or 'image'" });
            return;
          }
          const job = executor.rollback(parts[2], actor, why, mode);
          send(response, 200, { message: job.status.replace('_', ' '), job });
          return;
        }
        if (parts[3] === 'retry') {
          // Signed in with two factors: the person's own retry (a requireCode target needs no further code here).
          const job = executor.retry(parts[2], actor, { by: 'person' });
          send(response, 200, { message: job.status, job });
          return;
        }
      }
      if (parts[1] === 'targets' && parts[2] !== undefined && TARGET.test(parts[2]) && parts[3] === 'restart') {
        const health = await executor.restartTarget(parts[2], actor);
        send(response, 200, { message: `restarted; ${health}` });
        return;
      }
      send(response, 404, { code: 'not_found', message: 'no such action' });
    } catch (error) {
      if (error instanceof Refusal) send(response, 409, { code: error.code, message: error.message });
      else send(response, 500, { code: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  };

  return createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (!response.headersSent)
        send(response, 500, { code: 'error', message: error instanceof Error ? error.message : String(error) });
      else response.end();
    });
  });
}
