/**
 * A project linked to a hub job, deleted here (../code/projects-delete.ts, this module's `releaseProject` hook): the
 * hub is asked to unlink the job FIRST (signed `POST /app/jobs/unlink`), so the job's Code tab shows the project gone
 * rather than broken; this app's own copy of the link goes with the project; the delete answers `hub: 'unlinked'`.
 * With the hub unreachable the delete still goes through and answers `hub: 'failed'` (the person unlinks it on the
 * job there). Negative control: with the release planted out (`skipRelease`), the hub keeps naming the deleted project.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  AppLinkStatus,
  CodeProject,
  CodeProjectDeleted,
  CodeProjectDeletion,
} from '../../../src/api/contract/index.ts';
import { loadConfig } from '../../core/config.ts';
import { startServer, type RunningServer } from '../../core/server.ts';
import { LOCAL_MODULES } from '../index.ts';
import { projectDeleteSeams } from '../code/projects-delete.ts';
import { linkedJobOf } from './ops/store.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { StandInHub } from './testing/stand-in-hub.ts';

const TOKEN = randomBytes(24).toString('hex');

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

const job = (id: string) => ({
  id,
  businessId: 'biz-2',
  businessName: 'Harbor Works',
  title: `Job ${id}`,
  code: `SW-${id}`,
  phase: 'Build',
  status: 'ACTIVE',
  archived: false,
  projectManager: null,
});

describe('verify-app-link-project-delete (a deleted project lets go of its hub job)', () => {
  let dir: string;
  let hub: StandInHub;
  let server: RunningServer;

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  async function local<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
    const res = await fetch(`${server.url}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    return { status: res.status, json: (text === '' ? null : JSON.parse(text)) as T };
  }

  async function linkedProject(name: string): Promise<CodeProject> {
    const made = (await local<CodeProject>('POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).json;
    const linked = await local('PUT', `/v1/app-link/projects/${made.id}/job`, {
      launchSiteJobId: '12',
      businessId: 'biz-2',
    });
    expect(linked.status, JSON.stringify(linked.json)).toBe(200);
    expect(hub.jobLinks.has(made.id)).toBe(true);
    return made;
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-app-link-project-delete-'));
    appLinkSeams.reconnectDelayMs = () => 40;
    hub = new StandInHub({ apiVersion: '2.1', heartbeatMs: 150, capabilities: ['projects', 'api'] });
    await hub.start();
    hub.jobs = [job('12')];
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: process.env['T1_LOG'] ?? 'silent',
      HOST: '127.0.0.1',
      PORT: '0',
      LOCAL_TOKEN: TOKEN,
      DATABASE_URL: `sqlite:${join(dir, 'local.db')}`,
      SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
      MAIL_DRIVER: 'memory',
      JOBS_ENABLED: 'false',
      RATE_LIMIT_PER_MINUTE: '0',
      RATE_LIMIT_AUTH_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
      LAN_BIND: '127.0.0.1',
      LAN_PORT: '0',
      LAN_PREVIEW_PORT: '0',
      LAN_STATE_FILE: join(dir, 'lan.json'),
      WORKER_GATEWAY_BIND: '127.0.0.1',
      WORKER_GATEWAY_PORT: '0',
      LOCAL_SANDBOX: 'off',
    });
    server = await startServer(config, LOCAL_MODULES);
    const paired = await local<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hub.url, code: hub.issueCode() });
    expect(paired.status, JSON.stringify(paired.json)).toBe(200);
    await until(
      'connected',
      async () => (await local<AppLinkStatus>('GET', '/v1/app-link')).json.state === 'connected',
    );
  }, 60_000);

  afterAll(async () => {
    resetAppLinkSeams();
    await server.stop();
    await hub.stop().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    projectDeleteSeams.mutant = undefined;
  });

  it('unlinks the hub job first, then deletes: the hub names the project no more', async () => {
    const made = await linkedProject('Linked test');
    const preview = await local<CodeProjectDeletion>('GET', `/v1/code/projects/${made.id}/deletion`);
    expect(preview.json.linkedToHub).toBe(true);
    const deleted = await local<CodeProjectDeleted>('DELETE', `/v1/code/projects/${made.id}`);
    expect(deleted.status, JSON.stringify(deleted.json)).toBe(200);
    expect(deleted.json.hub).toBe('unlinked');
    expect(hub.jobLinks.has(made.id)).toBe(false);
    expect(hub.jobCalls.some((call) => call.path === '/app/jobs/unlink')).toBe(true);
    expect(await linkedJobOf(server.built.services.db, made.id)).toBeNull();
  });

  it('negative control: with the release planted out, the hub keeps naming the deleted project', async () => {
    projectDeleteSeams.mutant = 'skipRelease';
    const made = await linkedProject('Linked, not released');
    const deleted = await local<CodeProjectDeleted>('DELETE', `/v1/code/projects/${made.id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.json.hub).toBeNull();
    expect(hub.jobLinks.has(made.id)).toBe(true);
    hub.jobLinks.delete(made.id);
  });

  it('a project that is not linked asks the hub nothing', async () => {
    const made = (
      await local<CodeProject>('POST', '/v1/code/projects', { name: 'Unlinked', source: { kind: 'empty' } })
    ).json;
    const before = hub.jobCalls.filter((call) => call.path === '/app/jobs/unlink').length;
    const deleted = await local<CodeProjectDeleted>('DELETE', `/v1/code/projects/${made.id}`);
    expect(deleted.json.hub).toBeNull();
    expect(hub.jobCalls.filter((call) => call.path === '/app/jobs/unlink').length).toBe(before);
  });

  it('with the hub unreachable the project is still deleted, and the answer says the hub was not told', async () => {
    const made = await linkedProject('Linked, hub away');
    await hub.stop();
    const deleted = await local<CodeProjectDeleted>('DELETE', `/v1/code/projects/${made.id}`);
    expect(deleted.status, JSON.stringify(deleted.json)).toBe(200);
    expect(deleted.json.hub).toBe('failed');
    expect((await local('GET', `/v1/code/projects/${made.id}`)).status).toBe(404);
  }, 30_000);
});
