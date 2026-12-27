/**
 * The runner's API over the HMAC channel (channel.ts). Two kinds of client, each with its own secret: the hub's
 * deploys feature (`hub`: ask, watch, roll back, retry, confirm, out-of-office) and the watchdog (`watchdog`: its
 * poll, which is the fence, and a report that it rolled a job back by itself). Every answer is signed too.
 *
 *   GET  /v1/targets                    TargetView[]
 *   GET  /v1/jobs?target=&limit=        JobRecord[]
 *   POST /v1/jobs                       DeployRequest → JobRecord (201) | refusal (409)
 *   GET  /v1/jobs/:id?after=<seq>       JobView (log lines after <seq>)
 *   POST /v1/jobs/:id/rollback          { actor, why }
 *   POST /v1/jobs/:id/retry             { actor, code? }   (code: a requireCode target's aborted deploy)
 *   POST /v1/jobs/:id/confirm           { actor }
 *   POST /v1/out-of-office              { on, actor }
 *   GET  /v1/watch                      WatchView (watchdog only; records the poll)
 *   POST /v1/watchdog/took-over         { jobId, detail } (watchdog only)
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { exactObject, RequestError, str } from '../../runner/src/strict.ts';
import { NonceCache, signResponse, verifyRequest } from './channel.ts';
import type { ClientRole } from './config.ts';
import type { DeployExecutor } from './executor.ts';
import { TARGET_ID } from './config.ts';
import { parseActorBody, parseDeployRequest, parseRetryBody } from './request.ts';
import { Refusal } from './types.ts';

const BODY_CAP = 2 * 1024 * 1024;
const JOB_ID = /^[0-9a-f-]{36}$/;

export interface ApiClients {
  readonly secrets: ReadonlyMap<string, string>;
  readonly roles: ReadonlyMap<string, ClientRole>;
}

class HttpFailure extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_CAP) {
        reject(new HttpFailure(413, 'too_large', 'body too large'));
        request.destroy();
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

const json = (text: string): unknown => {
  if (text === '') return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpFailure(400, 'invalid', 'body is not JSON');
  }
};

export function createApi(executor: DeployExecutor, clients: ApiClients, log: (line: string) => void): Server {
  const nonces = new NonceCache();

  const route = async (
    role: ClientRole,
    clientId: string,
    method: string,
    url: URL,
    body: string,
  ): Promise<{ status: number; value: unknown }> => {
    const parts = url.pathname.split('/').filter((p) => p !== '');
    const need = (allowed: readonly ClientRole[]): void => {
      if (!allowed.includes(role)) throw new HttpFailure(403, 'forbidden', `a ${role} client cannot do that`);
    };
    if (parts[0] !== 'v1') throw new HttpFailure(404, 'not_found', 'no such route');
    const [, head, id, verb] = parts;
    if (method === 'GET' && head === 'targets' && id === undefined)
      return { status: 200, value: executor.targetViews() };
    if (method === 'GET' && head === 'watch' && id === undefined) {
      need(['watchdog']);
      executor.noteWatched();
      return { status: 200, value: executor.watchView() };
    }
    if (method === 'POST' && head === 'watchdog' && id === 'took-over') {
      need(['watchdog']);
      const r = exactObject(json(body), 'body', ['jobId', 'detail']);
      executor.watchdogTookOver(
        str(r['jobId'], 'body.jobId', JOB_ID, 36),
        str(r['detail'], 'body.detail', /^[\s\S]{1,1000}$/, 1000),
      );
      return { status: 200, value: { ok: true } };
    }
    if (method === 'POST' && head === 'out-of-office' && id === undefined) {
      need(['hub']);
      const r = exactObject(json(body), 'body', ['on', 'actor']);
      if (typeof r['on'] !== 'boolean') throw new HttpFailure(400, 'invalid', 'body.on: true or false');
      executor.setOutOfOffice(r['on'], `${clientId}:${str(r['actor'], 'body.actor', /^[\s\S]{1,120}$/, 120)}`);
      return { status: 200, value: { outOfOffice: executor.outOfOffice() } };
    }
    // A linked deployment's restart or stop (the app's databases module, each behind the person's approval card).
    if (method === 'POST' && head === 'targets' && id !== undefined && (verb === 'restart' || verb === 'stop')) {
      need(['hub']);
      if (!TARGET_ID.test(id)) throw new HttpFailure(400, 'invalid', 'not a target id');
      const b = parseActorBody(json(body), 'body', false);
      const actor = `${clientId}:${b.actor}`;
      if (verb === 'stop') {
        await executor.stopTarget(id, actor);
        return { status: 200, value: { message: 'stopped' } };
      }
      return { status: 200, value: { message: `restarted; ${await executor.restartTarget(id, actor)}` } };
    }
    if (head !== 'jobs') throw new HttpFailure(404, 'not_found', 'no such route');
    if (id === undefined) {
      if (method === 'GET') {
        const target = url.searchParams.get('target');
        const limit = Number(url.searchParams.get('limit') ?? '20');
        return {
          status: 200,
          value: executor.jobs(target ?? undefined, Number.isInteger(limit) && limit > 0 && limit <= 100 ? limit : 20),
        };
      }
      if (method === 'POST') {
        need(['hub']);
        return { status: 201, value: executor.admit(parseDeployRequest(json(body))) };
      }
      throw new HttpFailure(405, 'method', 'method not allowed');
    }
    if (!JOB_ID.test(id)) throw new HttpFailure(400, 'invalid', 'not a job id');
    if (method === 'GET' && verb === undefined) {
      const after = Number(url.searchParams.get('after') ?? '0');
      const view = executor.view(id, Number.isInteger(after) && after >= 0 ? after : 0);
      if (view === null) throw new HttpFailure(404, 'not_found', 'no such job');
      return { status: 200, value: view };
    }
    if (method !== 'POST') throw new HttpFailure(405, 'method', 'method not allowed');
    if (verb === 'rollback') {
      need(['hub', 'watchdog']);
      const b = parseActorBody(json(body), 'body', true);
      return { status: 200, value: executor.rollback(id, `${clientId}:${b.actor}`, b.why) };
    }
    if (verb === 'retry') {
      need(['hub']);
      const b = parseRetryBody(json(body), 'body');
      return {
        status: 200,
        value: executor.retry(id, `${clientId}:${b.actor}`, {
          by: 'hub',
          ...(b.code === undefined ? {} : { code: b.code }),
        }),
      };
    }
    if (verb === 'confirm') {
      need(['hub']);
      const b = parseActorBody(json(body), 'body', false);
      return { status: 200, value: await executor.confirm(id, `${clientId}:${b.actor}`, true) };
    }
    throw new HttpFailure(404, 'not_found', 'no such route');
  };

  return createServer((request: IncomingMessage, response: ServerResponse) => {
    void (async () => {
      const method = request.method ?? 'GET';
      const path = request.url ?? '/';
      let clientId = '';
      let nonce = '';
      let status = 500;
      let value: unknown = { code: 'error', message: 'internal error' };
      try {
        const body = await readBody(request);
        const verdict = verifyRequest(request.headers, clients.secrets, method, path, body, nonces);
        if (!verdict.ok) {
          // No client to sign for: the answer is unsigned, and a client treats it as no answer at all.
          response.writeHead(401, { 'content-type': 'application/json' });
          response.end(JSON.stringify({ code: 'unauthenticated', message: verdict.reason }));
          return;
        }
        clientId = verdict.clientId;
        nonce = verdict.nonce;
        const role = clients.roles.get(clientId);
        if (role === undefined) throw new HttpFailure(403, 'forbidden', 'client has no role');
        const answer = await route(role, clientId, method, new URL(path, 'http://runner'), body);
        status = answer.status;
        value = answer.value;
      } catch (error) {
        if (error instanceof HttpFailure) {
          status = error.status;
          value = { code: error.code, message: error.message };
        } else if (error instanceof Refusal) {
          status = 409;
          value = { code: error.code, message: error.message };
        } else if (error instanceof RequestError) {
          status = error.code === 'not_found' ? 404 : 400;
          value = { code: error.code, message: error.message };
        } else {
          log(`api ${method} ${path}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
        }
      }
      const text = JSON.stringify(value);
      response.writeHead(status, {
        'content-type': 'application/json',
        'x-cc-mac': signResponse(clientId, clients.secrets.get(clientId) ?? '', nonce, status, text),
      });
      response.end(text);
    })();
  });
}
