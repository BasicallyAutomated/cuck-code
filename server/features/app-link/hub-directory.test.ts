/**
 * The hub's directory here (accounts phase 5c, ./hub-directory.ts), on the real engine with two links (hub A 'link',
 * hub B 'hub-b') and the real page door (./testing/hosted-page.ts). Frames go in as the runner hands them over
 * (`syncHubDirectory`); verify-hub-directory.test.ts sends them over two stand-in hubs' streams.
 *
 *  - a frame makes an organisation per business and a password-less `synced` account per person, with memberships and
 *    the hub's roles; the second frame's rename, removed person, flipped `manage` and removed business each apply;
 *  - an address already here is never merged: no account, and the welcome still offers linking, after which the
 *    person has their businesses at once; a person with no email links the same way;
 *  - a membership made here survives everything (frames, a business leaving, unpairing);
 *  - hub B's directory never touches hub A's organisations or people, nor A's B's;
 *  - a malformed frame changes nothing;
 *  - unpairing hub A keeps the organisations, their projects and the accounts, and ends only the memberships A gave.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { sql, type RawBuilder } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  DirectoryPerson,
  DirectoryPersonList,
  GetHubWelcomeResult,
  MyOrganization,
  MyOrganizationList,
  Session,
} from '../../../src/api/contract/index.ts';
import { LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { syncHubDirectory } from './hub-directory.ts';
import { findHubPerson } from './hub-people.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { unlinkApp } from './service.ts';
import { hostedPage, pageTag, type HostedPage } from './testing/hosted-page.ts';

const TOKEN = randomBytes(24).toString('hex');
const OWNER = { email: 'owner@example.com', password: 'the owner password' };
const WELCOME = '/v1/auth/hub-welcome';
const B = 'hub-b';

const person = (personId: string, email: string | null, manage = false, name = personId) => ({
  personId,
  name,
  email,
  manage,
});

describe('the hub’s directory: organisations, accounts and memberships (accounts phase 5c)', () => {
  let t: TestServer;
  let page: HostedPage;
  const bearer = { authorization: `Bearer ${TOKEN}` };
  const db = () => t.handle.db;
  const rows = async <T>(query: RawBuilder<T>) => (await query.execute(db())).rows;
  const send = (linkId: string, businesses: unknown) =>
    syncHubDirectory(t.built.services, linkId, { type: 'directory', businesses });

  /** The organisation a link's business is (undefined: none). */
  const orgOf = async (linkId: string, businessId: string) =>
    (
      await rows(sql<{ org_id: string }>`select org_id from hub_businesses where link_id = ${linkId}
        and business_id = ${businessId}`)
    )[0]?.org_id;
  /** An organisation's name and members as [user, role, hub-given], by user id. */
  const org = async (orgId: string) => {
    const [row] = await rows(sql<{ name: string; personal: number; member_count: number }>`select name, personal,
      member_count from orgs where id = ${orgId}`);
    const members = await rows(sql<{ user_id: string; role_id: string; given: number }>`select m.user_id, m.role_id,
      (select count(*) from hub_memberships h where h.org_id = m.org_id and h.user_id = m.user_id) as given
      from org_members m where m.org_id = ${orgId} order by m.user_id`);
    return {
      name: row?.name,
      personal: Boolean(row?.personal),
      count: row?.member_count,
      members: members.map((member) => [member.user_id, member.role_id, member.given === 1] as const),
    };
  };
  const userByEmail = async (email: string) =>
    (
      await rows(sql<{ id: string; password_hash: string | null }>`select id, password_hash from users
        where email_normalized = ${email.toLowerCase()}`)
    )[0];
  const sorted = (list: (readonly [string, string, boolean])[]) => [...list].sort((a, b) => a[0].localeCompare(b[0]));
  const made = async (name: string, email: string, password: string): Promise<DirectoryPerson> => {
    const answer = await t.request('POST', '/v1/directory/people', {
      headers: bearer,
      body: { displayName: name, email, password },
    });
    expect(answer.statusCode, answer.body).toBe(200);
    return answer.json<DirectoryPerson>();
  };
  const addByHand = async (orgId: string, userId: string, roleId: string) => {
    const answer = await t.request('POST', `/v1/organizations/${orgId}/members`, {
      headers: bearer,
      body: { userId, roleId },
    });
    expect(answer.statusCode, answer.body).toBe(200);
  };
  const snapshot = async () => ({
    orgs: await rows(sql`select id, name, member_count from orgs order by id`),
    members: await rows(sql`select org_id, user_id, role_id from org_members order by org_id, user_id`),
    businesses: await rows(sql`select * from hub_businesses order by link_id, business_id`),
    given: await rows(sql`select * from hub_memberships order by org_id, user_id`),
    people: await rows(sql`select link_id, subject, user_id, origin from hub_people order by link_id, subject`),
    users: await rows(sql`select id from users order by id`),
  });
  const insertLink = (id: string, name: string, install: string) =>
    sql`insert into app_links (id, install_id, hub_url, hub_name, owner_name, linked_by_user_id, hub_version,
        hub_api_version, capabilities, heartbeat_ms, public_key, private_key_sealed, paired_at)
      values (${id}, ${install}, ${`https://${id}.example`}, ${name}, 'Alex', ${null}, '1.0.0', '2.12',
        '["hostedUi","hubDirectory"]', 1000, 'pk', 'sealed', ${t.now().toISOString()})`.execute(db());

  let tess: DirectoryPerson;
  let max: DirectoryPerson;
  let ada: string;
  let bob: string;
  let acmeA: string;
  let globexA: string;

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
    const onboarded = await t.request('POST', '/v1/auth/onboarding', {
      headers: bearer,
      body: { displayName: 'Owner', ...OWNER },
    });
    expect(onboarded.statusCode, onboarded.body).toBe(200);
    await insertLink('link', 'Hub A', 'install-a');
    await insertLink(B, 'Hub B', 'install-b');
    page = await hostedPage(t, TOKEN);
    tess = await made('Tess Taken', 'tess@example.com', 'tess password one');
    max = await made('Max Manual', 'max@example.com', 'max password one');
  });
  afterAll(async () => {
    resetAppLinkSeams();
    page.close();
    await t.close();
  });

  it('a frame: an organisation per business, a synced account per person, memberships with the hub’s roles', async () => {
    await send('link', [
      {
        id: 'acme',
        name: 'Acme Corp',
        people: [
          person('p-ada', 'ada@example.com', true, ' Ada Lovelace '),
          person('p-bob', 'bob@example.com'),
          person('p-tess', 'TESS@example.com'),
          person('p-nomail', null),
        ],
      },
      {
        id: 'globex',
        name: 'Globex',
        people: [person('p-ada', 'ada@example.com'), person('p-bob', 'bob@example.com', true)],
      },
    ]);
    ada = (await userByEmail('ada@example.com'))?.id ?? '';
    bob = (await userByEmail('bob@example.com'))?.id ?? '';
    expect(ada).not.toBe('');
    expect(bob).not.toBe('');
    // Password-less, not admins, each with their personal organisation; mapped as `synced` on hub A.
    expect(await userByEmail('ada@example.com')).toMatchObject({ password_hash: null });
    expect(await findHubPerson(db(), 'link', 'p-ada')).toMatchObject({ userId: ada, origin: 'synced' });
    expect(await findHubPerson(db(), 'link', 'p-bob')).toMatchObject({ userId: bob, origin: 'synced' });
    expect(await rows(sql`select user_id from server_admins where user_id in (${ada}, ${bob})`)).toEqual([]);
    const personal = await rows(sql<{ name: string }>`select o.name from orgs o join org_members m on m.org_id = o.id
      where m.user_id = ${ada} and o.personal = 1`);
    expect(personal).toEqual([{ name: 'Ada Lovelace' }]);
    // Never merged: Tess's address is an account here already, and nobody has none.
    expect(await findHubPerson(db(), 'link', 'p-tess')).toBeUndefined();
    expect(await findHubPerson(db(), 'link', 'p-nomail')).toBeUndefined();
    expect(await rows(sql`select id from users where email_normalized = 'tess@example.com'`)).toEqual([
      { id: tess.id },
    ]);
    // The organisations, the members and their roles.
    const acme = (await orgOf('link', 'acme')) ?? '';
    const globex = (await orgOf('link', 'globex')) ?? '';
    acmeA = acme;
    globexA = globex;
    expect(await org(acme)).toEqual({
      name: 'Acme Corp',
      personal: false,
      count: 2,
      members: sorted([
        [ada, 'admin', true],
        [bob, 'member', true],
      ]),
    });
    expect(await org(globex)).toMatchObject({
      name: 'Globex',
      members: sorted([
        [ada, 'member', true],
        [bob, 'admin', true],
      ]),
    });
    const audit = await rows(sql<{ actor_name: string; details: unknown }>`select actor_name, details from audit_events
      where action = 'account.hubCreated' and target_id = ${ada}`);
    const details = (value: unknown): unknown => (typeof value === 'string' ? JSON.parse(value) : value);
    expect(audit.map((row) => [row.actor_name, details(row.details)])).toEqual([
      ['Hub A', { hub: 'Hub A', subject: 'p-ada', synced: true }],
    ]);
    // Ada comes in through AutoHUB as herself, no welcome; her organisations are listed to her.
    const session = await page.call(pageTag({ subject: 'p-ada', email: 'ada@example.com' }), 'GET', '/v1/auth/session');
    expect(session.status, session.body).toBe(200);
    expect((JSON.parse(session.body) as Session).user.id).toBe(ada);
    // The same frame again changes nothing.
    const before = await snapshot();
    await send('link', [
      {
        id: 'acme',
        name: 'Acme Corp',
        people: [
          person('p-ada', 'ada@example.com', true, ' Ada Lovelace '),
          person('p-bob', 'bob@example.com'),
          person('p-tess', 'TESS@example.com'),
          person('p-nomail', null),
        ],
      },
      {
        id: 'globex',
        name: 'Globex',
        people: [person('p-ada', 'ada@example.com'), person('p-bob', 'bob@example.com', true)],
      },
    ]);
    expect(await snapshot()).toEqual(before);
  });

  it('the contract’s new fields: a business organisation’s hub, and the AutoHUBs a person comes from', async () => {
    const mine = await page.call(
      pageTag({ subject: 'p-ada', email: 'ada@example.com' }),
      'GET',
      '/v1/organizations/mine',
    );
    expect(mine.status, mine.body).toBe(200);
    const listed = (JSON.parse(mine.body) as MyOrganizationList).organizations;
    const byName = [...listed].sort((a, b) => a.name.localeCompare(b.name));
    expect(byName.map((each) => [each.name, each.personal, each.roleId, each.hub])).toEqual([
      ['Acme Corp', false, 'admin', { linkId: 'link', hubName: 'Hub A' }],
      ['Ada Lovelace', true, 'owner', null],
      ['Globex', false, 'member', { linkId: 'link', hubName: 'Hub A' }],
    ]);
    // The admins' list says where each person comes from; nobody else's rows carry it.
    const people = (await t.request('GET', '/v1/directory/people', { headers: bearer })).json<DirectoryPersonList>();
    const byId = new Map(people.people.map((each) => [each.id, each]));
    expect(byId.get(ada)).toMatchObject({ hubs: [{ linkId: 'link', hubName: 'Hub A' }], signIn: { autohubLinks: 1 } });
    expect(byId.get(LOCAL_USER_ID)?.hubs).toBeUndefined();
    expect(byId.get(tess.id)).toMatchObject({ signIn: { password: true, autohubLinks: 0 } });
    expect(byId.get(tess.id)?.hubs).toBeUndefined();
    // A new organisation made here says it is none of a hub's.
    const made = await t.request('POST', '/v1/organizations', { headers: bearer, body: { name: 'Local team' } });
    expect(made.json<MyOrganization>()).toMatchObject({ name: 'Local team', hub: null });
  });

  it('an address in use: the welcome still offers link, and linking gives their businesses at once', async () => {
    const acme = (await orgOf('link', 'acme')) ?? '';
    const globex = (await orgOf('link', 'globex')) ?? '';
    // Before Tess links, an admin adds her to Acme by hand (a membership made here) and Max to Globex.
    await addByHand(acme, tess.id, 'guest');
    await addByHand(globex, max.id, 'member');
    await send('link', [
      {
        id: 'acme',
        name: 'Acme Corp',
        people: [
          person('p-ada', 'ada@example.com', true),
          person('p-bob', 'bob@example.com'),
          person('p-tess', 'TESS@example.com'),
          person('p-nomail', null),
        ],
      },
      {
        id: 'globex',
        name: 'Globex',
        people: [
          person('p-ada', 'ada@example.com'),
          person('p-bob', 'bob@example.com', true),
          person('p-tess', 'TESS@example.com', true),
        ],
      },
    ]);
    const tag = pageTag({ subject: 'p-tess', name: 'Tess at the hub', email: 'TESS@example.com' });
    const welcome = JSON.parse((await page.call(tag, 'GET', WELCOME)).body) as GetHubWelcomeResult;
    expect(welcome).toMatchObject({ required: true, hubName: 'Hub A', addressTaken: true });
    expect((await page.call(tag, 'POST', WELCOME, { mode: 'create' })).status).toBe(409);
    const linked = await page.call(tag, 'POST', WELCOME, {
      mode: 'link',
      email: 'tess@example.com',
      password: 'tess password one',
    });
    expect(linked.status, linked.body).toBe(200);
    // At once: Globex as its admin (the hub's), and her Acme membership made here left as it was (no hub row).
    expect((await org(globex)).members).toContainEqual([tess.id, 'admin', true]);
    expect((await org(acme)).members).toContainEqual([tess.id, 'guest', false]);
    // A person with no email links an account they have (Max's) and has Acme at once, as a member.
    const none = pageTag({ subject: 'p-nomail', name: 'No Mail', email: null });
    expect((await page.call(none, 'POST', WELCOME, { mode: 'create' })).status).toBe(409);
    const maxLinked = await page.call(none, 'POST', WELCOME, {
      mode: 'link',
      email: 'max@example.com',
      password: 'max password one',
    });
    expect(maxLinked.status, maxLinked.body).toBe(200);
    expect((await org(acme)).members).toContainEqual([max.id, 'member', true]);
    // Max's Globex membership was made here: unlisted there, it stays and gets no hub row.
    expect((await org(globex)).members).toContainEqual([max.id, 'member', false]);
  });

  it('a second frame: a rename, a person removed, `manage` flipped, a business removed', async () => {
    const acme = (await orgOf('link', 'acme')) ?? '';
    const globex = (await orgOf('link', 'globex')) ?? '';
    await send('link', [
      {
        id: 'acme',
        name: 'Acme Incorporated',
        people: [person('p-ada', 'ada@example.com', false), person('p-tess', 'tess@example.com', true)],
      },
      { id: 'initech', name: 'Initech', people: [person('p-bob', 'bob@example.com')] },
    ]);
    // Renamed; Ada is a member now; Bob and Max (the no-email person, unlisted) left; Tess's manual guest stays.
    expect(await org(acme)).toEqual({
      name: 'Acme Incorporated',
      personal: false,
      count: 2,
      members: sorted([
        [ada, 'member', true],
        [tess.id, 'guest', false],
      ]),
    });
    // Globex left the directory: its row and the hub's memberships went; the organisation and Max's stay.
    expect(await orgOf('link', 'globex')).toBeUndefined();
    expect(await org(globex)).toEqual({
      name: 'Globex',
      personal: false,
      count: 1,
      members: [[max.id, 'member', false]],
    });
    const initech = (await orgOf('link', 'initech')) ?? '';
    expect(await org(initech)).toMatchObject({ name: 'Initech', members: [[bob, 'member', true]] });
    // The accounts all stay (Bob is in no Acme any more, still a person here).
    expect(await findHubPerson(db(), 'link', 'p-bob')).toMatchObject({ userId: bob });
  });

  it('hub B’s directory never touches hub A’s organisations or people (the same ids are other ones)', async () => {
    const initechA = (await orgOf('link', 'initech')) ?? '';
    const ofA = async () => ({
      businesses: await rows(sql`select * from hub_businesses where link_id = 'link' order by business_id`),
      given: await rows(sql`select * from hub_memberships where link_id = 'link' order by org_id, user_id`),
      people: await rows(sql`select subject, user_id, origin from hub_people where link_id = 'link' order by subject`),
      orgs: await Promise.all([acmeA, globexA, initechA].map(org)),
    });
    const before = await ofA();
    await send(B, [
      {
        id: 'acme',
        name: 'Acme of B',
        people: [person('p-ada', 'ada@example.com', true), person('p-zed', 'zed@example.com', true)],
      },
    ]);
    const acmeB = (await orgOf(B, 'acme')) ?? '';
    expect(acmeB).not.toBe('');
    expect(acmeB).not.toBe(acmeA);
    const zed = (await userByEmail('zed@example.com'))?.id ?? '';
    // B's p-ada is not A's: her address is taken here, so no account and no membership on B.
    expect(await org(acmeB)).toMatchObject({ name: 'Acme of B', members: [[zed, 'admin', true]] });
    expect(await findHubPerson(db(), B, 'p-ada')).toBeUndefined();
    // Every row of hub A, and its organisations, are as they were.
    expect(await ofA()).toEqual(before);
    // And A's next frame leaves B's alone.
    await send('link', [
      { id: 'acme', name: 'Acme Incorporated', people: [person('p-ada', 'ada@example.com', true)] },
      { id: 'initech', name: 'Initech', people: [person('p-bob', 'bob@example.com')] },
    ]);
    expect(await org(acmeB)).toMatchObject({ name: 'Acme of B', members: [[zed, 'admin', true]] });
  });

  it('a malformed frame changes nothing', async () => {
    const before = await snapshot();
    const good = { id: 'acme', name: 'Acme', people: [person('p-new', 'new@example.com', true)] };
    for (const businesses of [
      [good, { id: 'bad id', name: 'x', people: [] }],
      [good, { id: 'two', name: 'Two', people: [person('p-x', 'not-an-email')] }],
      [good, { id: 'two', name: 'Two', people: [{ personId: 'p-y', name: 'Y', email: null }] }],
      [good, good],
      'none',
    ]) {
      await send('link', businesses);
    }
    await syncHubDirectory(t.built.services, 'link', { type: 'hubMachines', businesses: [good] });
    expect(await snapshot()).toEqual(before);
    expect(await userByEmail('new@example.com')).toBeUndefined();
  });

  it('unpairing hub A keeps organisations, projects and accounts, and ends only the memberships A gave', async () => {
    const acme = (await orgOf('link', 'acme')) ?? '';
    const initech = (await orgOf('link', 'initech')) ?? '';
    const acmeB = (await orgOf(B, 'acme')) ?? '';
    const project = randomUUID();
    await sql`insert into code_projects (id, scope, org_id, name) values (${project}, 'org', ${acme}, 'Acme app')`.execute(
      db(),
    );
    appLinkSeams.fetch = () => Promise.reject(new Error('the hub is away'));
    await unlinkApp(t.built.services, 'link');
    expect(await rows(sql`select id from app_links`)).toEqual([{ id: B }]);
    // A's businesses and hub people went; the organisations, the project and the accounts stay.
    expect(await rows(sql`select * from hub_businesses where link_id = 'link'`)).toEqual([]);
    expect(await rows(sql`select * from hub_people where link_id = 'link'`)).toEqual([]);
    expect(await org(acme)).toEqual({
      name: 'Acme Incorporated',
      personal: false,
      count: 1,
      members: [[tess.id, 'guest', false]],
    });
    expect(await org(initech)).toMatchObject({ name: 'Initech', count: 0, members: [] });
    expect(await rows(sql`select id from code_projects where id = ${project}`)).toEqual([{ id: project }]);
    for (const id of [ada, bob, tess.id, max.id]) {
      expect(await rows(sql`select id from users where id = ${id} and disabled_at is null`)).toHaveLength(1);
    }
    // Hub B is untouched.
    expect(await org(acmeB)).toMatchObject({ name: 'Acme of B', count: 1 });
    // Admins add people by hand to what is now an ordinary organisation.
    await addByHand(initech, bob, 'member');
    expect((await org(initech)).members).toEqual([[bob, 'member', false]]);
    // A later pairing that takes the id 'link' is another hub (C), with a business of the same id: A's last directory
    // (Ada an admin of 'acme') is never applied to C's person of the same id.
    await insertLink('link', 'Hub C', 'install-c');
    await sql`update app_links set hub_url = 'https://hub-c.example' where id = 'link'`.execute(db());
    const acmeC = randomUUID();
    await sql`insert into orgs (id, name, personal, member_count) values (${acmeC}, 'Acme of C', 0, 0)`.execute(db());
    await sql`insert into hub_businesses (link_id, business_id, org_id, name)
      values ('link', 'acme', ${acmeC}, 'Acme of C')`.execute(db());
    const fresh = await page.call(pageTag({ subject: 'p-ada', email: 'ada-at-c@example.com' }), 'POST', WELCOME, {
      mode: 'create',
    });
    expect(fresh.status, fresh.body).toBe(200);
    const cara = (JSON.parse(fresh.body) as Session).user.id;
    expect(cara).not.toBe(LOCAL_USER_ID);
    expect(await org(acmeC)).toMatchObject({ members: [] });
  });
});
