/**
 * Who may do what, against the security review (phase6/6l-security-review.md):
 *  2. any signed-in person could list a deploy-desk target in their own personal organisation and stop the owner's
 *     production by pressing their own card: only this app's admins file AND decide a stop or restart;
 *  9. guests and members saw where a database lives (file, machine, folder, credential name): only managers do.
 */
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  LinkedDatabase,
  LinkedDatabaseList,
  LinkedDeployment,
  LinkedDeploymentList,
} from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { forwardedPerson } from '../../core/http/client-ip.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personPrincipal } from '../../test/people.ts';
import type { AgentSession } from '@cuckcode/agent-runtime';
import { startContextSections } from '../sessions/start-context.ts';
import { cardSeams } from './cards.ts';
import { RESOURCES_LABEL } from './start-slot.ts';
import { controlSeams, mayControlDeployments } from './control.ts';
import { deskSeams } from './views.ts';

describe('only admins stop or restart; only managers see where a database lives', () => {
  let t: TestServer;
  const asked: string[] = [];
  const as = (userId: string, account?: string) => ({
    ...(forwardedPerson(userId) as Record<string, string>),
    ...(account === undefined ? {} : { 'x-cuck-account': account }),
  });

  beforeAll(async () => {
    cardSeams.pollMs = 10;
    deskSeams.targets = () => [{ id: 'prod-web', name: 'Production web' }];
    controlSeams.runner = () => ({
      control: (targetId, action) => {
        asked.push(`${action} ${targetId}`);
        return Promise.resolve('ok');
      },
    });
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'cc-databases-access-')));
    t = await testServer({ PROJECTS_ROOT: path.join(root, 'projects') });
    const file = path.join(root, 'x.db');
    const made = new DatabaseSync(file);
    made.exec('create table t (id integer primary key)');
    made.close();
    await t.request('POST', '/v1/databases', { body: { name: 'Shop', engine: 'sqlite', filePath: file } });
  });
  afterAll(async () => {
    cardSeams.pollMs = 500;
    deskSeams.targets = null;
    controlSeams.runner = null;
    await t.close();
  });

  it('refuses a stop or restart filed by anyone but an admin of this app, in any organisation', async () => {
    const personal = await addOrg(t.handle.db, 'Mallory', true);
    const mallory = await addPerson(t.handle.db, { name: 'Mallory', orgs: [{ orgId: personal, role: 'owner' }] });
    // Mallory owns her personal organisation (projects.manage there) and lists the owner's production target in it.
    const made = await t.request('POST', '/v1/deployments', {
      headers: as(mallory, personal),
      body: { targetId: 'prod-web' },
    });
    expect(made.statusCode, made.body).toBe(200);
    const id = made.json<LinkedDeployment>().id;
    const stop = await t.request('POST', `/v1/deployments/${id}/control`, {
      headers: as(mallory, personal),
      body: { action: 'stop' },
    });
    expect(stop.statusCode).toBe(403);
    // She is not shown the desk's targets either.
    const list = await t.request('GET', '/v1/deployments', { headers: as(mallory, personal) });
    expect(list.json<LinkedDeploymentList>().targets).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('lets only an admin of this app decide one, whoever filed it', async () => {
    const team = await addOrg(t.handle.db, 'Team');
    const manager = await addPerson(t.handle.db, { name: 'Manager', orgs: [{ orgId: team, role: 'owner' }] });
    expect(mayControlDeployments(await personPrincipal(t.handle.db, manager, new Date(), team))).toBe(false);
    expect(mayControlDeployments(await personPrincipal(t.handle.db, LOCAL_USER_ID, new Date(), LOCAL_ORG_ID))).toBe(
      true,
    );
  });

  it('shows a database’s file, machine, folder and credential to its managers only', async () => {
    const guest = await addPerson(t.handle.db, { name: 'Guest', orgs: [{ orgId: LOCAL_ORG_ID, role: 'guest' }] });
    const seen = (
      await t.request('GET', '/v1/databases', { headers: as(guest, LOCAL_ORG_ID) })
    ).json<LinkedDatabaseList>();
    expect(
      seen.databases.map((each) => [each.name, each.filePath, each.machineId, each.machineFolder, each.credentialName]),
    ).toEqual([['Shop', null, null, null, null]]);
    const mine = (await t.request('GET', '/v1/databases')).json<LinkedDatabaseList>();
    expect((mine.databases[0] as LinkedDatabase).filePath).not.toBeNull();
  });

  it('frames the linked resources’ names and notes as data in the starting context (finding 10)', async () => {
    const project = (
      await t.request('POST', '/v1/code/projects', { body: { name: 'p', source: { kind: 'empty' } } })
    ).json<{ id: string }>();
    const shop = (await t.request('GET', '/v1/databases')).json<LinkedDatabaseList>().databases[0];
    await t.request('PUT', `/v1/databases/${shop?.id ?? ''}/projects/${project.id}`);
    const me = await personPrincipal(t.handle.db, LOCAL_USER_ID, new Date(), LOCAL_ORG_ID);
    const sections = await startContextSections(t.built.services, me)(
      { id: 's', projectId: project.id } as unknown as AgentSession,
      new AbortController().signal,
    );
    const text = sections.find((section) => section.label === RESOURCES_LABEL)?.text ?? '';
    expect(text).toMatch(/<untrusted origin="linked_databases">\n- Shop \(SQLite\)\n<\/untrusted>/);
  });
});
