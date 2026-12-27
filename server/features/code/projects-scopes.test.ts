/**
 * verify-project-scopes, accounts phase 3a (2026-12-04; ported from the archived server-mode proof, A1.3): what
 * each person's projects list shows in each of their views, and what they may open by id, on the real engine (SQLite)
 * with five people:
 *
 *  - the first person (an admin) in their personal organisation;
 *  - Alice, owner of the shared organisation Acme, and Bob, a member of it, each with a personal organisation;
 *  - Carol, with only her personal organisation, whom Alice shares projects with (a personal one among them);
 *  - Dave, an admin of this app, whose server projects Bob is a member of.
 *
 * Each list equals its expected set (no leak, nothing missing): personal projects only in the Personal view, an
 * organisation's view only its projects and the ones of it shared with the person, server projects in an admin's or a
 * member's Personal view. Every project outside a person's reach is `not_found` by id; an admin opens any; an admin's
 * `scope=all` lists every project, anyone else's is `forbidden`. A member opens a shared project, never changes it.
 * NEGATIVE CONTROL: a planted allow-all predicate leaks, and the same leak check reports it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, CursorPage } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders, personPrincipal } from '../../test/people.ts';
import { projectsDb, type ScopeFilter } from './projects-repo.ts';
import { listProjects, visibleProjects } from './projects-service.ts';

/** The ids `seen` that are not in `allowed`: what the check reports as a leak. */
const leaksOf = (seen: readonly string[], allowed: ReadonlySet<string>) => seen.filter((id) => !allowed.has(id));

/** A planted bypass: a scope predicate that lets everything through. */
const allowAll: ScopeFilter = () => (eb) => eb.val(true);

type Who = 'first' | 'alice' | 'bob' | 'carol' | 'dave';

describe('verify-project-scopes: views, opening by id and sharing (accounts phase 3a)', () => {
  let t: TestServer;
  let acme: string;
  const people = {} as Record<Who, { readonly id: string; readonly personal: string }>;
  const ids: Record<string, string> = {};

  /** A request as `who`, in `account` (their Personal view when left out). */
  const as = (who: Who, account?: string) => {
    const person = people[who];
    const headers = personHeaders(person.id, account ?? person.personal);
    return (method: string, url: string, body?: unknown) =>
      t.request(method, url, { headers, ...(body === undefined ? {} : { body }) });
  };
  const create = async (who: Who, name: string, scope?: string, account?: string) => {
    const made = await as(who, account)('POST', '/v1/code/projects', {
      name,
      ...(scope === undefined ? {} : { scope }),
      source: { kind: 'empty' },
    });
    expect(made.statusCode, made.body).toBe(200);
    ids[name] = made.json<CodeProject>().id;
  };
  const listed = async (who: Who, account?: string, query = '') => {
    const page = await as(who, account)('GET', `/v1/code/projects?limit=100${query}`);
    expect(page.statusCode, page.body).toBe(200);
    return page.json<CursorPage<CodeProject>>().data.map((project) => project.id);
  };
  const set = (...names: string[]) => new Set(names.map((name) => ids[name] ?? `missing ${name}`));
  const share = async (owner: Who, name: string, withWho: Who, account?: string) => {
    const added = await as(owner, account)('POST', `/v1/code/projects/${ids[name] ?? ''}/members`, {
      userId: people[withWho].id,
    });
    expect(added.statusCode, added.body).toBe(200);
  };

  beforeAll(async () => {
    t = await testServer();
    const db = t.handle.db;
    acme = await addOrg(db, 'Acme');
    people.first = { id: LOCAL_USER_ID, personal: LOCAL_ORG_ID };
    for (const who of ['alice', 'bob', 'carol', 'dave'] as const) {
      const personal = await addOrg(db, `${who} (personal)`, true);
      const orgs: { orgId: string; role: 'owner' | 'member' }[] = [{ orgId: personal, role: 'owner' }];
      if (who === 'alice') orgs.push({ orgId: acme, role: 'owner' });
      if (who === 'bob') orgs.push({ orgId: acme, role: 'member' });
      people[who] = { id: await addPerson(db, { name: who, orgs, admin: who === 'dave' }), personal };
    }
    await create('first', 'First-org');
    await create('first', 'First-personal', 'personal');
    await create('alice', 'A-personal', 'personal');
    await create('alice', 'Acme-1', 'org', acme);
    await create('alice', 'Acme-2', 'org', acme);
    await create('bob', 'B-personal', 'personal');
    await create('dave', 'S1', 'server');
    await create('dave', 'S2', 'server');
    // Alice shares her personal project and one of Acme's with Carol (no organisation in common); Dave shares S1 with Bob.
    await share('alice', 'A-personal', 'carol');
    await share('alice', 'Acme-2', 'carol', acme);
    await share('dave', 'S1', 'bob');
  });
  afterAll(async () => t.close());

  it('the principal knows the Personal view: their own personal organisation, never a shared one', async () => {
    const alice = await personPrincipal(t.handle.db, people.alice.id, t.now(), people.alice.personal);
    expect(alice.org).toMatchObject({ id: people.alice.personal, personal: true });
    const inAcme = await personPrincipal(t.handle.db, people.alice.id, t.now(), acme);
    expect(inAcme.org).toMatchObject({ id: acme, personal: false });
  });

  it('each view lists exactly its projects: personal ones only in the Personal view, never in an organisation’s', async () => {
    const views: readonly [Who, string | undefined, ReadonlySet<string>][] = [
      ['first', undefined, set('First-org', 'First-personal', 'S1', 'S2')],
      ['alice', undefined, set('A-personal')],
      ['alice', acme, set('Acme-1', 'Acme-2')],
      ['bob', undefined, set('B-personal', 'S1')],
      ['bob', acme, set('Acme-1', 'Acme-2')],
      ['carol', undefined, set('A-personal', 'Acme-2')],
      ['dave', undefined, set('S1', 'S2')],
    ];
    for (const [who, account, expected] of views) {
      const seen = await listed(who, account);
      expect(leaksOf(seen, expected), `${who} ${account ?? 'personal'}`).toEqual([]);
      expect(new Set(seen), `${who} ${account ?? 'personal'}`).toEqual(expected);
    }
  });

  it('a personal project is not listed in an organisation view but is in the personal view', async () => {
    expect(await listed('alice')).toContain(ids['A-personal']);
    expect(await listed('alice', acme)).not.toContain(ids['A-personal']);
    // Shared with Carol, it is in her Personal view too; Bob's (Acme's) organisation view never shows it.
    expect(await listed('carol')).toContain(ids['A-personal']);
    expect(await listed('bob', acme)).not.toContain(ids['A-personal']);
  });

  it('every project outside a person’s reach is not found by id; what they see opens in any of their views', async () => {
    const reach: readonly [Who, string | undefined, ReadonlySet<string>][] = [
      ['alice', undefined, set('A-personal')],
      // Their own personal project opens from an organisation view too (it is only not listed there).
      ['alice', acme, set('A-personal', 'Acme-1', 'Acme-2')],
      ['bob', undefined, set('B-personal', 'S1')],
      ['bob', acme, set('B-personal', 'S1', 'Acme-1', 'Acme-2')],
      ['carol', undefined, set('A-personal', 'Acme-2')],
    ];
    for (const [who, account, opens] of reach) {
      for (const [name, id] of Object.entries(ids)) {
        const status = (await as(who, account)('GET', `/v1/code/projects/${id}`)).statusCode;
        expect(status, `${who} ${account ?? 'personal'} ${name}`).toBe(opens.has(id) ? 200 : 404);
      }
    }
  });

  it('an admin opens any project by id, and still lists only their own view', async () => {
    for (const who of ['dave', 'first'] as const) {
      for (const [name, id] of Object.entries(ids)) {
        expect((await as(who)('GET', `/v1/code/projects/${id}`)).statusCode, `${who} ${name}`).toBe(200);
      }
    }
    expect(new Set(await listed('dave'))).toEqual(set('S1', 'S2'));
  });

  it('an admin’s scope=all lists everyone’s projects, a non-admin’s scope=all is 403', async () => {
    const every = new Set(Object.values(ids));
    for (const who of ['dave', 'first'] as const)
      expect(new Set(await listed(who, undefined, '&scope=all'))).toEqual(every);
    for (const [who, account] of [
      ['alice', acme],
      ['bob', undefined],
      ['carol', undefined],
    ] as const) {
      const refused = await as(who, account)('GET', '/v1/code/projects?limit=100&scope=all');
      expect(refused.statusCode, who).toBe(403);
    }
    // Only `all` is a scope here.
    expect((await as('dave')('GET', '/v1/code/projects?limit=100&scope=mine')).statusCode).toBe(400);
  });

  it('a member may open a project but not change it; its manager and an admin may', async () => {
    const patch = (who: Who, name: string, account?: string) =>
      as(who, account)('PATCH', `/v1/code/projects/${ids[name] ?? ''}`, { name: `${name}*` });
    expect((await patch('carol', 'A-personal')).statusCode).toBe(403);
    expect((await patch('carol', 'Acme-2')).statusCode).toBe(403);
    expect((await patch('bob', 'S1')).statusCode).toBe(403);
    expect((await patch('carol', 'B-personal')).statusCode).toBe(404);
    expect((await patch('alice', 'A-personal')).statusCode).toBe(200);
    expect((await patch('alice', 'Acme-2', acme)).statusCode).toBe(200);
    // Admins manage any project (2026-12-04).
    expect((await patch('dave', 'B-personal')).statusCode).toBe(200);
  });

  it('NEGATIVE CONTROL: a planted allow-all predicate leaks, and the leak check catches it', async () => {
    const carol = await personPrincipal(t.handle.db, people.carol.id, t.now(), people.carol.personal);
    const expected = set('A-personal', 'Acme-2');
    const real = await listProjects(t.handle.db, carol, { limit: 100 });
    expect(
      leaksOf(
        real.data.map((project) => project.id),
        expected,
      ),
    ).toEqual([]);
    const mutant = await listProjects(t.handle.db, carol, { limit: 100 }, allowAll);
    expect(
      leaksOf(
        mutant.data.map((project) => project.id),
        expected,
      ).length,
    ).toBeGreaterThan(0);
    const db = projectsDb(t.handle.db);
    const byId = (await visibleProjects(db, carol, allowAll).execute()).map((row) => row.id);
    expect(leaksOf(byId, expected)).toContain(ids['B-personal']);
  });
});
