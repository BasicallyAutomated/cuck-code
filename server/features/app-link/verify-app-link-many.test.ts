/**
 * verify-app-link-many (accounts phase 4b, 2026-12-04). The real local engine (LOCAL_MODULES on SQLite, the routes through `app.inject`) against TWO
 * stand-in hubs on loopback (./testing/stand-in-hub.ts), both paired at once:
 *
 *   §1  each pairs: the first is 'link', the second a fresh id; both connect; GET /v1/app-links says each (its own
 *       hub, state, offer); GET /v1/app-link answers the first; the same hub twice is refused
 *   §2  settings per link: B's off reaches B's offer only; every paired hub is offered
 *       every capability (hub workers, publishes, hub tools too); the single-link routes refuse a change (409, naming
 *       both) while there are two
 *   §3  a hub's ops act for its own link: each links the same project to its own job and sees only its own; B
 *       unlinking (naming A's job) leaves A's; B's publish is B's; B's api.call cannot read or unpair a link
 *   §4  agents: the same agent id offered by both hubs is two machines; A's offer retires only A's
 *   §5  unlinking A by its id leaves B running, B's people and agents intact, no account touched; B is then the
 *       primary, and the single-link routes work again with one link
 * Mutant (caught): `api.call` guarding only `/v1/app-link…` (B reads the other link's status through `/v1/app-links`).
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  AppLinkCapability,
  AppLinkHubMachine,
  AppLinkProject,
  AppLinkUpItem,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinks, AppLinkStatus, CodeProject, MachinesData } from '../../../src/api/contract/index.ts';
import { buildApp, migrationSources, type BuiltApp } from '../../core/app.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { loadConfig } from '../../core/config.ts';
import { createDb, type DbHandle } from '../../core/db/port.ts';
import { addOrg, addPerson } from '../../test/people.ts';
import { LOCAL_MODULES } from '../index.ts';
import { hubMachineId } from '../machines/hub-agents.ts';
import { findHubPerson, linkHubPerson } from './hub-people.ts';
import { linkedJobOf } from './ops/store.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { StandInHub } from './testing/stand-in-hub.ts';
import { publishStatus } from './transfers/publish.ts';

const OFFER: readonly AppLinkCapability[] = [
  'projects',
  'rows',
  'transfers',
  'sessions',
  'api',
  'events',
  'hubMachines',
  'leases',
  'hostedUi',
  'hubWorkers',
  'hubTools',
];

async function until(what: string, check: () => boolean | Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`timed out waiting for: ${what}`);
}

const agent = (agentId: string, name: string): AppLinkHubMachine => ({
  agentId,
  name,
  platform: 'linux',
  online: true,
  maxLevel: 'direct',
  routes: ['relay'],
  fingerprint: null,
});

describe('verify-app-link-many (accounts phase 4b: several AutoHUBs at once)', () => {
  let dir: string;
  let handle: DbHandle;
  let built: BuiltApp;
  const hubA = new StandInHub({ heartbeatMs: 120, apiVersion: '2.11', capabilities: OFFER });
  const hubB = new StandInHub({ heartbeatMs: 120, apiVersion: '2.11', capabilities: OFFER });
  let idA = '';
  let idB = '';
  let project: CodeProject;
  let ada = '';

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- a JSON reply's type is the caller's to assert
  const call = async <T>(method: string, url: string, body?: unknown): Promise<{ status: number; json: T }> => {
    const res = await built.app.inject({
      method: method as 'GET',
      url,
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    });
    return { status: res.statusCode, json: (res.body === '' ? null : res.json()) as T };
  };
  const links = async () => (await call<AppLinks>('GET', '/v1/app-links')).json.links;
  const linkOf = async (id: string) => (await links()).find((link) => link.linkId === id);
  const db = () => built.services.db;
  /** One request from a hub; the reply item. */
  const ask = async (hub: StandInHub, request: Readonly<Record<string, unknown>>) => {
    const reply = (await hub.ask(request as never, 45_000)) as Extract<AppLinkUpItem, { type: 'reply' }>;
    return reply;
  };
  const machines = async () => (await call<MachinesData>('GET', '/v1/machines')).json.machines;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-app-link-many-'));
    appLinkSeams.reconnectDelayMs = () => 50;
    await hubA.start();
    await hubB.start();
    const file = join(dir, 'local.db');
    handle = createDb({ url: file });
    await handle.migrate(migrationSources(LOCAL_MODULES));
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: `sqlite:${file}`,
      SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
      MAIL_DRIVER: 'memory',
      JOBS_ENABLED: 'false',
      RATE_LIMIT_PER_MINUTE: '0',
      RATE_LIMIT_AUTH_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
    });
    built = buildApp({ config, database: handle, modules: LOCAL_MODULES });
    await built.app.ready();
    project = (await call<CodeProject>('POST', '/v1/code/projects', { name: 'Shared', source: { kind: 'empty' } }))
      .json;
    ada = await addPerson(db(), { name: 'Ada', orgs: [{ orgId: await addOrg(db(), 'Ada', true), role: 'owner' }] });
  }, 60_000);
  afterEach(() => {
    appLinkSeams.guardLinkRoutes = () => true;
  });
  afterAll(async () => {
    resetAppLinkSeams();
    await built.app.close();
    await handle.close();
    await hubA.stop();
    await hubB.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('§1 both hubs pair and connect, each its own link; the same hub twice is refused', async () => {
    const a = await call<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hubA.url, code: hubA.issueCode() });
    expect(a.status, JSON.stringify(a.json)).toBe(200);
    idA = a.json.linkId ?? '';
    expect(idA).toBe('link');
    const b = await call<AppLinkStatus>('POST', '/v1/app-link/pair', { hubUrl: hubB.url, code: hubB.issueCode() });
    expect(b.status, JSON.stringify(b.json)).toBe(200);
    idB = b.json.linkId ?? '';
    expect(idB).not.toBe('link');
    expect(idB.length).toBeGreaterThan(0);
    await until('both connected', async () => (await links()).every((link) => link.state === 'connected'));
    const listed = await links();
    expect(listed.map((link) => [link.linkId, link.hub?.url])).toEqual([
      [idA, hubA.url],
      [idB, hubB.url],
    ]);
    expect(hubA.installs.size).toBe(1);
    expect(hubB.installs.size).toBe(1);
    expect(hubA.openStreams).toBe(1);
    expect(hubB.openStreams).toBe(1);
    // The single link's route answers the first.
    expect((await call<AppLinkStatus>('GET', '/v1/app-link')).json.linkId).toBe(idA);
    // The same hub again: refused, nothing added.
    const again = await call('POST', '/v1/app-link/pair', { hubUrl: hubB.url, code: hubB.issueCode() });
    expect(again.status).toBe(409);
    expect(await links()).toHaveLength(2);
  });

  it('§2 settings and offers per link; the single-link routes refuse a change while there are two', async () => {
    // Every paired hub is offered every capability: hub workers, publishes, hub tools too (2026-12-05).
    expect((await linkOf(idA))?.capabilities).toEqual(expect.arrayContaining(['hubWorkers', 'transfers', 'hubTools']));
    const offeredB = (await linkOf(idB))?.capabilities ?? [];
    for (const every of ['hubWorkers', 'transfers', 'hubTools']) expect(offeredB).toContain(every);
    expect(offeredB).toContain('hostedUi');
    const opened = hubB.streamsOpened.length;
    const off = await call<AppLinkStatus>('PUT', `/v1/app-links/${idB}/hosted-ui`, { enabled: false });
    expect(off.status, JSON.stringify(off.json)).toBe(200);
    expect(off.json).toMatchObject({ linkId: idB, hostedUi: false });
    // B reconnects and no longer offers the pages; A, untouched, still does.
    await until('B reconnected without hostedUi', async () => {
      const b = await linkOf(idB);
      return hubB.streamsOpened.length > opened && b?.state === 'connected' && !b.capabilities.includes('hostedUi');
    });
    expect(await linkOf(idA)).toMatchObject({ hostedUi: true, state: 'connected' });
    expect((await linkOf(idA))?.capabilities).toContain('hostedUi');
    // The single-link routes: a change names its link.
    const unlinkOld = await call<{ error: { message: string } }>('DELETE', '/v1/app-link');
    expect(unlinkOld.status).toBe(409);
    expect(unlinkOld.json.error.message).toContain(idA);
    expect(unlinkOld.json.error.message).toContain(idB);
    expect((await call('PUT', '/v1/app-link/hosted-ui', { enabled: true })).status).toBe(409);
    expect(await links()).toHaveLength(2);
    // A link that is not there: 404.
    expect((await call('DELETE', '/v1/app-links/no-such-link')).status).toBe(404);
    expect((await call('PUT', '/v1/app-links/no-such-link/hosted-ui', { enabled: true })).status).toBe(404);
    const reopened = hubB.streamsOpened.length;
    expect((await call('PUT', `/v1/app-links/${idB}/hosted-ui`, { enabled: true })).json).toMatchObject({
      hostedUi: true,
    });
    // Switched back on, B reconnects once more: the next section asks B over its new stream.
    await until('B reconnected with hostedUi', async () => {
      const b = await linkOf(idB);
      return hubB.streamsOpened.length > reopened && hubB.openStreams === 1 && b?.state === 'connected';
    });
  });

  it('§3 a hub’s ops act for its own link only', async () => {
    const linkJob = (hub: StandInHub, job: string) =>
      ask(hub, { op: 'projects.linkJob', projectId: project.id, launchSiteJobId: job, businessId: `biz-${job}` });
    expect((await linkJob(hubA, 'job-a')).ok).toBe(true);
    expect((await linkJob(hubB, 'job-b')).ok).toBe(true);
    const jobOn = async (hub: StandInHub) => {
      const reply = await ask(hub, { op: 'projects.list' });
      return reply.ok ? (reply.result as unknown as AppLinkProject[]).find((p) => p.id === project.id)?.job : 'refused';
    };
    expect(await jobOn(hubA)).toEqual({ launchSiteJobId: 'job-a', businessId: 'biz-job-a' });
    expect(await jobOn(hubB)).toEqual({ launchSiteJobId: 'job-b', businessId: 'biz-job-b' });
    // Hub B unlinks naming A's job: nothing of A's goes.
    const stale = await ask(hubB, { op: 'projects.unlinkJob', projectId: project.id, launchSiteJobId: 'job-a' });
    expect(stale).toMatchObject({ ok: true, result: { unlinked: null } });
    expect(await linkedJobOf(db(), project.id, idA)).toMatchObject({ launchSiteJobId: 'job-a' });
    // B's publish: taken from B and kept under B's link (never A's).
    const publish = await ask(hubB, {
      op: 'builds.publish',
      publishId: 'pub-b',
      projectId: project.id,
      title: 'Shared',
      maxBytes: 1_000_000,
      pieceBytes: 100_000,
    });
    expect(publish).toMatchObject({ ok: true, result: { publishId: 'pub-b', accepted: true } });
    expect(await publishStatus(built.services, 'pub-b', idB)).toBeDefined();
    expect(await publishStatus(built.services, 'pub-b', idA)).toBeUndefined();
    // B's api.call reaches no link route: neither the list nor an unlink of A.
    for (const [method, path] of [
      ['GET', '/v1/app-links'],
      ['DELETE', `/v1/app-links/${idA}`],
      ['PUT', `/v1/app-links/${idA}/hosted-ui`],
      ['DELETE', '/v1/app-link'],
    ] as const) {
      const reply = await ask(hubB, {
        op: 'api.call',
        method,
        path,
        ...(method === 'PUT' ? { body: { enabled: false } } : {}),
      });
      expect(reply, `${method} ${path}`).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    }
    expect((await linkOf(idA))?.state).toBe('connected');
  }, 180_000);

  it('§4 one agent id on both hubs is two machines; A’s offer retires only A’s', async () => {
    hubA.offerMachines([agent('agent-x', 'X at A')]);
    hubB.offerMachines([agent('agent-x', 'X at B'), agent('agent-y', 'Y at B')]);
    const xA = hubMachineId('agent-x');
    const xB = hubMachineId('agent-x', idB);
    const yB = hubMachineId('agent-y', idB);
    await until('three agent machines', async () => {
      const ids = (await machines()).map((machine) => machine.id);
      return [xA, xB, yB].every((id) => ids.includes(id));
    });
    expect(xA).not.toBe(xB);
    const named = new Map((await machines()).map((machine) => [machine.id, machine.name]));
    expect(named.get(xA)).toBe('X at A');
    expect(named.get(xB)).toBe('X at B');
    hubA.offerMachines([]);
    await until('A’s agent gone', async () => !(await machines()).some((machine) => machine.id === xA));
    const left = (await machines()).map((machine) => machine.id);
    expect(left).toEqual(expect.arrayContaining([xB, yB]));
  });

  it('§5 unlinking A leaves B running, its people and agents intact; one link left, the old routes work', async () => {
    // A hub person on each link (both Ada).
    await linkHubPerson(db(), { linkId: idA, subject: 'ada-at-a', userId: ada }, 'linked', new Date());
    await linkHubPerson(db(), { linkId: idB, subject: 'ada-at-b', userId: ada }, 'linked', new Date());
    hubA.offerMachines([agent('agent-z', 'Z at A')]);
    const zA = hubMachineId('agent-z');
    await until('A’s agent', async () => (await machines()).some((machine) => machine.id === zA));
    const streamsB = hubB.streamsOpened.length;
    const unlinked = await call<AppLinkStatus>('DELETE', `/v1/app-links/${idA}`);
    expect(unlinked.status, JSON.stringify(unlinked.json)).toBe(200);
    expect(unlinked.json).toMatchObject({ linkId: null, state: 'unlinked' });
    expect(hubA.unlinked).toHaveLength(1);
    expect(hubA.openStreams).toBe(0);
    // A's people and agents go; B's stay; no account goes.
    expect(await findHubPerson(db(), idA, 'ada-at-a')).toBeUndefined();
    expect(await findHubPerson(db(), idB, 'ada-at-b')).toMatchObject({ userId: ada });
    const people = await sql<{
      n: number;
    }>`select count(*) as n from users where id in (${ada}, ${LOCAL_USER_ID})`.execute(db());
    expect(people.rows[0]?.n).toBe(2);
    await until('A’s agent retired', async () => !(await machines()).some((machine) => machine.id === zA));
    const left = (await machines()).map((machine) => machine.id);
    expect(left).toEqual(expect.arrayContaining([hubMachineId('agent-x', idB), hubMachineId('agent-y', idB)]));
    // B is the primary now (it reconnects once to offer what only the primary offers) and keeps running.
    await until('B connected as the primary', async () => {
      const b = await linkOf(idB);
      return hubB.streamsOpened.length > streamsB && b?.state === 'connected' && b.capabilities.includes('hubWorkers');
    });
    expect(await links()).toHaveLength(1);
    expect((await call<AppLinkStatus>('GET', '/v1/app-link')).json.linkId).toBe(idB);
    // The single-link routes work with one link again.
    const switched = await call<AppLinkStatus>('PUT', '/v1/app-link/hosted-ui', { enabled: true });
    expect(switched.status).toBe(200);
    expect(switched.json.linkId).toBe(idB);
  });

  it('mutant (caught): api.call guarding only /v1/app-link… lets hub B read every link', async () => {
    appLinkSeams.guardLinkRoutes = () => false;
    const reply = await ask(hubB, { op: 'api.call', method: 'GET', path: '/v1/app-links' });
    expect(reply.ok).toBe(true);
  });
});
