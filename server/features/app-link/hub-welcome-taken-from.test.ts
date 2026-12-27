/**
 * Accounts phase 5 (its walk): a person in two AutoHUBs is never at a dead end. Pat's account was made password-less
 * by hub A's directory (`synced`); in hub B the welcome says the address is taken (never merged by email, owner
 * decision) and names where the account is from (`takenFrom`: hub A), so Pat opens the app from hub A, sets a password
 * there and links it in hub B with it. An account with a password reads `takenFrom: null` (linking with it works as
 * is); an address nobody has here gets no `takenFrom` at all. On the real engine behind the real page door with two
 * links (./testing/hosted-page.ts).
 */
import { randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GetHubWelcomeResult, Session } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { syncHubDirectory } from './hub-directory.ts';
import { hostedPage, pageTag, type HostedPage } from './testing/hosted-page.ts';

const TOKEN = randomBytes(24).toString('hex');
const OWNER = { email: 'owner@example.com', password: 'the owner password' };
const WELCOME = '/v1/auth/hub-welcome';
const A = 'link';
const B = 'hub-b';

const welcomeOf = (answer: { body: string }): GetHubWelcomeResult => JSON.parse(answer.body) as GetHubWelcomeResult;

describe('the welcome names where a taken password-less account is from (accounts phase 5)', () => {
  let t: TestServer;
  let page: HostedPage;
  const bearer = { authorization: `Bearer ${TOKEN}` };
  /** A page tunnel of hub `linkId` for the hub person `subject`. */
  const through = (linkId: string, subject: string, email: string | null, name = subject) => ({
    ...pageTag({ subject, name, email }),
    linkId,
  });
  const insertLink = (id: string, name: string) =>
    sql`insert into app_links (id, install_id, hub_url, hub_name, owner_name, linked_by_user_id, hub_version,
        hub_api_version, capabilities, heartbeat_ms, public_key, private_key_sealed, paired_at)
      values (${id}, ${`install-${id}`}, ${`https://${id}.example`}, ${name}, 'Alex', ${null}, '1.0.0', '2.12',
        '["hostedUi","hubDirectory"]', 1000, 'pk', 'sealed', ${t.now().toISOString()})`.execute(t.handle.db);

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
    const onboarded = await t.request('POST', '/v1/auth/onboarding', {
      headers: bearer,
      body: { displayName: 'Owner', ...OWNER },
    });
    expect(onboarded.statusCode, onboarded.body).toBe(200);
    await insertLink(A, 'Hub A');
    await insertLink(B, 'Hub B');
    page = await hostedPage(t, TOKEN);
    // Hub A's directory makes Pat's account, password-less.
    await syncHubDirectory(t.built.services, A, {
      type: 'directory',
      businesses: [
        {
          id: 'acme',
          name: 'Acme',
          people: [{ personId: 'p-pat', name: 'Pat', email: 'pat@example.com', manage: false }],
        },
      ],
    });
    const dana = await t.request('POST', '/v1/directory/people', {
      headers: bearer,
      body: { displayName: 'Dana', email: 'dana@example.com', password: 'dana password one' },
    });
    expect(dana.statusCode, dana.body).toBe(200);
  });
  afterAll(async () => {
    page.close();
    await t.close();
  });

  it('Pat in hub B: the address is taken, and the account is from hub A', async () => {
    const welcome = welcomeOf(await page.call(through(B, 'b-pat', 'PAT@example.com', 'Pat at B'), 'GET', WELCOME));
    expect(welcome).toEqual({
      required: true,
      hubName: 'Hub B',
      name: 'Pat at B',
      email: 'PAT@example.com',
      addressTaken: true,
      takenFrom: 'Hub A',
    });
  });

  it('an account with a password: taken, from nowhere to go first (`takenFrom` null)', async () => {
    const welcome = welcomeOf(await page.call(through(B, 'b-dana', 'dana@example.com'), 'GET', WELCOME));
    expect(welcome).toMatchObject({ required: true, addressTaken: true, takenFrom: null });
  });

  it('an address nobody has here: no `takenFrom` at all', async () => {
    const welcome = welcomeOf(await page.call(through(B, 'b-nina', 'nina@example.com'), 'GET', WELCOME));
    expect(welcome).toMatchObject({ required: true, addressTaken: false });
    expect(welcome).not.toHaveProperty('takenFrom');
  });

  it('the path works: Pat sets a password from hub A, then links it in hub B; the welcome there is done', async () => {
    const pat = through(A, 'p-pat', 'pat@example.com', 'Pat');
    const set = await page.call(pat, 'POST', '/v1/directory/me/password', { password: 'pat password one' });
    expect(set.status, set.body).toBe(200);
    const atB = through(B, 'b-pat', 'pat@example.com', 'Pat at B');
    expect(welcomeOf(await page.call(atB, 'GET', WELCOME))).toMatchObject({ addressTaken: true, takenFrom: null });
    const linked = await page.call(atB, 'POST', WELCOME, {
      mode: 'link',
      email: 'pat@example.com',
      password: 'pat password one',
    });
    expect(linked.status, linked.body).toBe(200);
    const session = await page.call(atB, 'GET', '/v1/auth/session');
    expect(session.status, session.body).toBe(200);
    expect((JSON.parse(session.body) as Session).user.email).toBe('pat@example.com');
  });
});
