/**
 * The same AutoHUB paired again knows its people again (accounts phase 5c, owner's follow-up 2026-12-06;
 * ./hub-people.ts › restoreHubPerson): when the same hub ADDRESS is paired again under a new link id, every person that
 * hub had mapped (synced by its directory, created at its welcome, or linked) gets that mapping back, as the page door
 * meets them or as the directory lists them: a synced person lands in their own account with no welcome, a person who
 * linked with a password needs not link again, and the directory gives their memberships. Never across hub addresses,
 * a disabled account stays refused, and a person who unlinked that hub themselves is not re-attached. The real engine
 * behind the real page door (./testing/hosted-page.ts); links are rows as pairing writes them.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { sql, type RawBuilder } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DirectoryPerson, GetHubWelcomeResult, Session } from '../../../src/api/contract/index.ts';
import type { TunnelTag } from '../machines/tunnel-door.ts';
import { disablePerson } from '../../test/people.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { syncHubDirectory } from './hub-directory.ts';
import { findHubPerson } from './hub-people.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { unlinkApp } from './service.ts';
import { hostedPage, pageTag, type HostedPage } from './testing/hosted-page.ts';

const TOKEN = randomBytes(24).toString('hex');
const HUB_A = 'https://hub-a.example/api/plugins/cuck';
const HUB_C = 'https://hub-c.example/api/plugins/cuck';
const WELCOME = '/v1/auth/hub-welcome';

describe('the same hub paired again knows its people again (accounts phase 5c)', () => {
  let t: TestServer;
  let page: HostedPage;
  const bearer = { authorization: `Bearer ${TOKEN}` };
  const db = () => t.handle.db;
  const rows = async <T>(query: RawBuilder<T>) => (await query.execute(db())).rows;
  const insertLink = (id: string, url: string) =>
    sql`insert into app_links (id, install_id, hub_url, hub_name, owner_name, linked_by_user_id, hub_version,
        hub_api_version, capabilities, heartbeat_ms, public_key, private_key_sealed, paired_at)
      values (${id}, ${`install-${randomUUID()}`}, ${url}, ${`Hub ${id}`}, 'Alex', ${null}, '1.0.0', '2.12',
        '["hostedUi","hubDirectory"]', 1000, 'pk', 'sealed', ${t.now().toISOString()})`.execute(db());
  const tag = (linkId: string, subject: string, email: string | null): TunnelTag => ({
    ...pageTag({ subject, name: subject, email }),
    linkId,
  });
  /** Who the page is for `subject` on `linkId`: a person's id, 'welcome' (a hub viewer), or the refusal's status. */
  const who = async (linkId: string, subject: string, email: string | null): Promise<string> => {
    const session = await page.call(tag(linkId, subject, email), 'GET', '/v1/auth/session');
    if (session.status === 200) return (JSON.parse(session.body) as Session).user.id;
    const welcome = await page.call(tag(linkId, subject, email), 'GET', WELCOME);
    if (welcome.status === 200 && (JSON.parse(welcome.body) as GetHubWelcomeResult).required) return 'welcome';
    return `refused ${String(session.status)}`;
  };
  const made = async (name: string, email: string, password: string): Promise<string> => {
    const answer = await t.request('POST', '/v1/directory/people', {
      headers: bearer,
      body: { displayName: name, email, password },
    });
    expect(answer.statusCode, answer.body).toBe(200);
    return answer.json<DirectoryPerson>().id;
  };
  const link = async (linkId: string, subject: string, email: string, password: string) => {
    const answer = await page.call(tag(linkId, subject, email), 'POST', WELCOME, { mode: 'link', email, password });
    expect(answer.status, answer.body).toBe(200);
  };
  const person = (personId: string, email: string) => ({ personId, name: personId, email, manage: false });
  const ACME = (ids: readonly (readonly [string, string])[]) => [
    { id: 'acme', name: 'Acme', people: ids.map(([id, email]) => person(id, email)) },
  ];
  const membersOf = async (linkId: string) =>
    (
      await rows(sql<{ email: string }>`select u.email from org_members m join users u on u.id = m.user_id
        join hub_businesses b on b.org_id = m.org_id where b.link_id = ${linkId} and b.business_id = 'acme'
        order by u.email`)
    ).map((row) => row.email);

  const ids = { sid: '', sam: '', lin: '', uli: '', dis: '' };
  const LISTED = [
    ['p-sid', 'sid@example.com'],
    ['p-sam', 'sam@example.com'],
    ['p-lin', 'lin@example.com'],
    ['p-uli', 'uli@example.com'],
    ['p-dis', 'dis@example.com'],
  ] as const;

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
    const onboarded = await t.request('POST', '/v1/auth/onboarding', {
      headers: bearer,
      body: { displayName: 'Owner', email: 'owner@example.com', password: 'the owner password' },
    });
    expect(onboarded.statusCode, onboarded.body).toBe(200);
    page = await hostedPage(t, TOKEN);
    appLinkSeams.fetch = () => Promise.reject(new Error('the hub is away'));
    ids.lin = await made('Lin Linked', 'lin@example.com', 'lin password one');
    ids.uli = await made('Uli Unlinked', 'uli@example.com', 'uli password one');
    await insertLink('link', HUB_A);
    // Hub A: Sid, Sam and Dis synced by its directory; Lin and Uli (addresses here already) linked at its welcome.
    await syncHubDirectory(t.built.services, 'link', { type: 'directory', businesses: ACME(LISTED) });
    ids.sid = (await findHubPerson(db(), 'link', 'p-sid'))?.userId ?? '';
    ids.sam = (await findHubPerson(db(), 'link', 'p-sam'))?.userId ?? '';
    ids.dis = (await findHubPerson(db(), 'link', 'p-dis'))?.userId ?? '';
    await link('link', 'p-lin', 'lin@example.com', 'lin password one');
    await link('link', 'p-uli', 'uli@example.com', 'uli password one');
    expect(await who('link', 'p-sid', 'sid@example.com')).toBe(ids.sid);
    expect(await who('link', 'p-lin', 'lin@example.com')).toBe(ids.lin);
    // Uli removes that link herself (she has a password); Dis is disabled here.
    const unlinked = await page.call(
      tag('link', 'p-uli', 'uli@example.com'),
      'DELETE',
      '/v1/directory/me/autohub-links/link',
    );
    expect(unlinked.status, unlinked.body).toBe(200);
    expect(await who('link', 'p-uli', 'uli@example.com')).toBe('welcome');
    await disablePerson(db(), ids.dis, t.now());
    await unlinkApp(t.built.services, 'link');
    expect(await rows(sql`select * from hub_people`)).toEqual([]);
  });
  afterAll(async () => {
    resetAppLinkSeams();
    page.close();
    await t.close();
  });

  it('a different hub address with the same subjects maps nobody: the welcome, as today', async () => {
    await insertLink('hub-c', HUB_C);
    expect(await who('hub-c', 'p-sid', 'sid@example.com')).toBe('welcome');
    expect(await who('hub-c', 'p-lin', 'lin@example.com')).toBe('welcome');
    await syncHubDirectory(t.built.services, 'hub-c', { type: 'directory', businesses: ACME(LISTED) });
    expect(await rows(sql`select subject from hub_people where link_id = 'hub-c'`)).toEqual([]);
    expect(await membersOf('hub-c')).toEqual([]);
  });

  it('the same address paired again: the page meets Sid and Lin as themselves, no welcome, no second link', async () => {
    await insertLink('again', HUB_A);
    expect(await who('again', 'p-sid', 'sid@example.com')).toBe(ids.sid);
    expect(await who('again', 'p-lin', 'lin@example.com')).toBe(ids.lin);
    expect(await findHubPerson(db(), 'again', 'p-sid')).toMatchObject({ userId: ids.sid, origin: 'synced' });
    expect(await findHubPerson(db(), 'again', 'p-lin')).toMatchObject({ userId: ids.lin, origin: 'linked' });
    // Dis is disabled: refused, as a mapped disabled person is. Uli unlinked that hub herself: the welcome.
    expect(await who('again', 'p-dis', 'dis@example.com')).toBe('refused 401');
    expect(await who('again', 'p-uli', 'uli@example.com')).toBe('welcome');
    expect(await findHubPerson(db(), 'again', 'p-uli')).toBeUndefined();
  });

  it('and its directory maps the rest (Sam) and gives every one of them their memberships', async () => {
    await syncHubDirectory(t.built.services, 'again', { type: 'directory', businesses: ACME(LISTED) });
    expect(await findHubPerson(db(), 'again', 'p-sam')).toMatchObject({ userId: ids.sam, origin: 'synced' });
    expect(await findHubPerson(db(), 'again', 'p-uli')).toBeUndefined();
    expect(await membersOf('again')).toEqual([
      'dis@example.com',
      'lin@example.com',
      'sam@example.com',
      'sid@example.com',
    ]);
    expect(await who('again', 'p-sam', 'sam@example.com')).toBe(ids.sam);
    // No account was made for anyone again.
    expect(await rows(sql`select id from users where email_normalized like '%@example.com'`)).toHaveLength(6);
  });
});
