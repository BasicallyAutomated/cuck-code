/**
 * A listed project names who it belongs to (CodeProject.owner, accounts phase 3c), on the real engine (SQLite): a
 * personal project its person, an organisation project its organisation, a server-wide one nobody (null). The same
 * owner shows to whoever lists it: its owner, a person it is shared with (from no common organisation), and an
 * admin's "Everyone's projects".
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CursorPage } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders } from '../../test/people.ts';

type Who = 'first' | 'alice' | 'carol' | 'dave';

describe('a listed project names its owner (accounts phase 3c)', () => {
  let t: TestServer;
  let acme: string;
  const people = {} as Record<Who, { readonly id: string; readonly personal: string }>;
  const ids: Record<string, string> = {};

  const as = (who: Who, account?: string) => {
    const person = people[who];
    const headers = personHeaders(person.id, account ?? person.personal);
    return (method: string, url: string, body?: unknown) =>
      t.request(method, url, { headers, ...(body === undefined ? {} : { body }) });
  };
  const create = async (who: Who, name: string, scope: string, account?: string) => {
    const made = await as(who, account)('POST', '/v1/code/projects', { name, scope, source: { kind: 'empty' } });
    expect(made.statusCode, made.body).toBe(200);
    ids[name] = made.json<CodeProject>().id;
    return made.json<CodeProject>();
  };
  /** The owner of each listed project, by project name. */
  const ownersListed = async (who: Who, account?: string, query = '') => {
    const page = await as(who, account)('GET', `/v1/code/projects?limit=100${query}`);
    expect(page.statusCode, page.body).toBe(200);
    return Object.fromEntries(
      page.json<CursorPage<CodeProject>>().data.map((project) => [project.name, project.owner]),
    );
  };

  beforeAll(async () => {
    t = await testServer();
    const db = t.handle.db;
    acme = await addOrg(db, 'Acme');
    people.first = { id: LOCAL_USER_ID, personal: LOCAL_ORG_ID };
    for (const who of ['alice', 'carol', 'dave'] as const) {
      const personal = await addOrg(db, `${who} (personal)`, true);
      const orgs: { orgId: string; role: 'owner' | 'member' }[] = [{ orgId: personal, role: 'owner' }];
      if (who === 'alice') orgs.push({ orgId: acme, role: 'owner' });
      const name = { alice: 'Alice Ames', carol: 'Carol Chu', dave: 'Dave Diaz' }[who];
      people[who] = { id: await addPerson(db, { name, orgs, admin: who === 'dave' }), personal };
    }
    await create('alice', 'Alice notes', 'personal');
    await create('alice', 'Acme site', 'org', acme);
    await create('dave', 'Shared server', 'server');
    for (const name of ['Alice notes', 'Acme site'] as const) {
      const added = await as('alice', name === 'Acme site' ? acme : undefined)(
        'POST',
        `/v1/code/projects/${ids[name] ?? ''}/members`,
        { userId: people.carol.id },
      );
      expect(added.statusCode, added.body).toBe(200);
    }
  });
  afterAll(async () => t.close());

  it('names a personal project’s person and an organisation project’s organisation, for its owner', async () => {
    expect(await ownersListed('alice')).toEqual({ 'Alice notes': { id: people.alice.id, name: 'Alice Ames' } });
    expect(await ownersListed('alice', acme)).toEqual({ 'Acme site': { id: acme, name: 'Acme' } });
  });

  it('names the same owner to a person it is shared with, from no common organisation', async () => {
    expect(await ownersListed('carol')).toEqual({
      'Alice notes': { id: people.alice.id, name: 'Alice Ames' },
      'Acme site': { id: acme, name: 'Acme' },
    });
  });

  it('a server-wide project has no owner (null), in an admin’s list and in Everyone’s projects', async () => {
    expect(await ownersListed('dave')).toEqual({ 'Shared server': null });
    const everyone = await ownersListed('dave', undefined, '&scope=all');
    expect(everyone).toMatchObject({
      'Alice notes': { id: people.alice.id, name: 'Alice Ames' },
      'Acme site': { id: acme, name: 'Acme' },
      'Shared server': null,
    });
    // Every project of Everyone's projects names its owner (none is left out), whoever made it.
    const page = await as('first')('GET', '/v1/code/projects?limit=100&scope=all');
    for (const project of page.json<CursorPage<CodeProject>>().data) expect(project.owner, project.name).toBeDefined();
  });

  it('a project created in the first person’s personal organisation names that organisation', async () => {
    await create('first', 'First legacy', 'org');
    const listed = await ownersListed('first');
    expect(listed['First legacy']).toEqual({ id: LOCAL_ORG_ID, name: expect.any(String) as string });
  });
});
