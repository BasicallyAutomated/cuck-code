/**
 * A hub's ops act for its own link only (accounts phase 4b; ./ops/index.ts, ./ops/store.ts, ./work-store.ts,
 * ./page-identity.ts). The real engine with two links stored ('link', the first hub, and 'hub-b'), each hub's request
 * answered through its own link's relay, as the runner does:
 *
 *  - jobs: each hub links the same project to a job of its own; each hub's project set shows only its own job; hub A
 *    unlinking (even naming B's job) leaves B's; the producers read the first link's job, with its link;
 *  - hand-offs, turns and work: one hub's task id, work id and report numbers are its own;
 *  - pages: a viewer maps only through the people of the link its tunnel came on; a tunnel of a link this app no
 *    longer has is refused.
 * Mutant (caught): a page lookup that ignores the link (A's viewer is B's person).
 */
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AppLinkProject, AppLinkUpItem } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson } from '../../test/people.ts';
import type { TunnelTag } from '../machines/tunnel-door.ts';
import { relayFor } from './events.ts';
import { findHubPerson, linkHubPerson } from './hub-people.ts';
import { answerRequest } from './ops/index.ts';
import { handoffOf, linkedJobIfAny, linkedJobOf, recordHandoff, recordTurn, linkOfSession } from './ops/store.ts';
import { pageIdentity, pageIdentitySeams, resetPageIdentitySeams } from './page-identity.ts';
import { decide, keepWork, markVerifying, workOf } from './work-store.ts';

const A = 'link';
const B = 'hub-b';
const PROJECT = '5b0c9e4e-0000-4000-8000-00000000c0de';
const SESSION = '5b0c9e4e-0000-4000-8000-00000000beef';

describe('a hub’s ops act for its own link only (accounts phase 4b)', () => {
  let t: TestServer;
  let ada: string;
  let request = 0;
  const db = () => t.handle.db;

  const ask = async (linkId: string, body: Readonly<Record<string, unknown>>): Promise<unknown> => {
    request += 1;
    const reply: AppLinkUpItem = await answerRequest(t.built.services, relayFor(t.built.services, linkId), {
      type: 'request',
      requestId: `r${String(request)}`,
      actor: { subject: `${linkId}-admin`, displayName: 'Hub admin' },
      request: body as never,
    });
    if (reply.type !== 'reply') throw new Error('no reply');
    if (!reply.ok) throw new Error(`${reply.error.code}: ${reply.error.message}`);
    return reply.result;
  };
  const jobOn = async (linkId: string): Promise<AppLinkProject['job'] | undefined> =>
    ((await ask(linkId, { op: 'projects.list' })) as AppLinkProject[]).find((project) => project.id === PROJECT)?.job;

  const insertLink = (id: string, url: string) =>
    sql`insert into app_links (id, install_id, hub_url, hub_name, owner_name, linked_by_user_id, hub_version,
        hub_api_version, capabilities, heartbeat_ms, public_key, private_key_sealed, paired_at)
      values (${id}, ${`install-${id}`}, ${url}, ${`Hub ${id}`}, 'Owner', ${LOCAL_USER_ID}, '1.0.0', '2.11',
        '["hostedUi"]', 1000, 'pk', 'sealed', ${t.now().toISOString()})`.execute(db());

  beforeAll(async () => {
    t = await testServer();
    await insertLink(A, 'https://hub-a.example');
    await insertLink(B, 'https://hub-b.example');
    const at = t.now();
    await db()
      .$extendTables<{ code_projects: Record<string, unknown> }>()
      .insertInto('code_projects')
      .values({
        id: PROJECT,
        scope: 'org',
        org_id: LOCAL_ORG_ID,
        owner_id: null,
        created_by: LOCAL_USER_ID,
        name: 'Shared site',
        permission_mode: 'ask',
        settings: '{}',
        branch: null,
        created_at: at,
        updated_at: at,
      })
      .execute();
    ada = await addPerson(db(), { name: 'Ada', orgs: [{ orgId: await addOrg(db(), 'A', true), role: 'owner' }] });
    // `hub-ada` is Ada on hub B, and nobody on hub A.
    await linkHubPerson(db(), { linkId: B, subject: 'hub-ada', userId: ada }, 'linked', t.now());
  });
  afterEach(() => {
    resetPageIdentitySeams();
  });
  afterAll(async () => {
    await t.close();
  });

  it('each hub links the project to its own job, sees only its own, and cannot unlink the other’s', async () => {
    await ask(A, { op: 'projects.linkJob', projectId: PROJECT, launchSiteJobId: 'job-a', businessId: 'biz-a' });
    await ask(B, { op: 'projects.linkJob', projectId: PROJECT, launchSiteJobId: 'job-b', businessId: 'biz-b' });
    expect(await jobOn(A)).toEqual({ launchSiteJobId: 'job-a', businessId: 'biz-a' });
    expect(await jobOn(B)).toEqual({ launchSiteJobId: 'job-b', businessId: 'biz-b' });
    // Hub A unlinks, naming B's job, then its own: B's stays.
    expect(await ask(A, { op: 'projects.unlinkJob', projectId: PROJECT, launchSiteJobId: 'job-b' })).toEqual({
      projectId: PROJECT,
      unlinked: null,
    });
    expect(await ask(A, { op: 'projects.unlinkJob', projectId: PROJECT })).toMatchObject({
      unlinked: { launchSiteJobId: 'job-a' },
    });
    expect(await linkedJobOf(db(), PROJECT, A)).toBeNull();
    expect(await linkedJobOf(db(), PROJECT, B)).toMatchObject({ launchSiteJobId: 'job-b' });
    expect(await jobOn(B)).toEqual({ launchSiteJobId: 'job-b', businessId: 'biz-b' });
    // The producers (spend, insights) name B's job, and the row goes to B.
    expect(await linkedJobIfAny(db(), PROJECT)).toMatchObject({ linkId: B, launchSiteJobId: 'job-b' });
    await ask(A, { op: 'projects.linkJob', projectId: PROJECT, launchSiteJobId: 'job-a2', businessId: 'biz-a' });
    expect(await linkedJobIfAny(db(), PROJECT)).toMatchObject({ linkId: A, launchSiteJobId: 'job-a2' });
  });

  it('a hand-off, a turn and a piece of work are their hub’s: the same ids on two hubs are two', async () => {
    const at = t.now();
    const handed = { hubTaskId: 'task-1', projectId: PROJECT, sessionId: SESSION, title: 'Fix it' };
    await recordHandoff(db(), { ...handed, messageId: 'm-a' }, 'hub', at, A);
    await recordHandoff(db(), { ...handed, messageId: 'm-b' }, 'hub', at, B);
    expect((await handoffOf(db(), 'task-1', A))?.messageId).toBe('m-a');
    expect((await handoffOf(db(), 'task-1', B))?.messageId).toBe('m-b');
    expect(await handoffOf(db(), 'task-1', 'gone')).toBeNull();
    await recordTurn(db(), { runKey: 'run-a', sessionId: SESSION, projectId: PROJECT }, at, A);
    await recordTurn(db(), { runKey: 'run-b', sessionId: SESSION, projectId: PROJECT }, at, B);
    expect(await linkOfSession(db(), SESSION)).toBe(B);
    const work = {
      workId: 'work-1',
      hubTaskId: 'task-1',
      projectId: PROJECT,
      sessionId: SESSION,
      title: 'Fix it',
      goal: 'It works',
      turnId: 'm-a',
      maxAttempts: 2,
    };
    await keepWork(db(), { ...work, linkId: A }, at);
    await keepWork(db(), { ...work, linkId: B, title: 'Fix it at B' }, at);
    expect((await workOf(db(), 'work-1', B))?.title).toBe('Fix it at B');
    expect((await workOf(db(), 'work-1', A))?.title).toBe('Fix it');
    // Each hub numbers its own reports: both are 1.
    for (const linkId of [A, B]) {
      await markVerifying(db(), { linkId, workId: 'work-1' }, at);
      await decide(db(), { linkId, workId: 'work-1' }, 'done', 'ok', at);
    }
    expect((await workOf(db(), 'work-1', A))?.seq).toBe(1);
    expect((await workOf(db(), 'work-1', B))?.seq).toBe(1);
  });

  it('a page viewer maps only through the people of the link its tunnel came on', async () => {
    const tag = (linkId?: string): TunnelTag => ({
      tunnelId: `wt_${'P'.repeat(22)}`,
      agentId: 'hub-ada',
      kind: 'page',
      viewer: { subject: 'hub-ada', name: 'Ada', email: null },
      ...(linkId === undefined ? {} : { linkId }),
    });
    expect(await pageIdentity(db(), tag(B))).toEqual({ kind: 'person', userId: ada, press: false });
    // The same hub person through hub A (named, or the first link by default): nobody there, the welcome only.
    for (const viaA of [tag(A), tag()]) {
      expect(await pageIdentity(db(), viaA)).toEqual({
        kind: 'viewer',
        viewer: { linkId: A, subject: 'hub-ada', name: 'Ada', email: null },
      });
    }
    expect(await pageIdentity(db(), tag('gone'))).toEqual({ kind: 'refused' });
  });

  describe('mutants, each caught', () => {
    it('a page lookup that ignores the link: A’s viewer is B’s person', async () => {
      pageIdentitySeams.find = (handle, _linkId, subject) => findHubPerson(handle, B, subject);
      expect(
        await pageIdentity(db(), {
          tunnelId: `wt_${'M'.repeat(22)}`,
          agentId: 'hub-ada',
          kind: 'page',
          viewer: { subject: 'hub-ada', name: 'Ada', email: null },
        }),
      ).toMatchObject({ kind: 'person', userId: ada });
    });
  });
});
