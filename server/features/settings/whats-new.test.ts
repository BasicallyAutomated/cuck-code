/**
 * What's new in the person's account (accounts phase 6; GET/PATCH /v1/settings/whats-new, ./module.ts): nothing
 * recorded for a new account, each field kept forwards only, the rest of the settings row untouched, and always the
 * caller's own record: a second person reads and writes only theirs, whatever the body names.
 *
 * NEGATIVE CONTROL: the first person's record exists and reads back for them, so Bea's empty answer is the rule, not a
 * missing row.
 */
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WhatsNewSettings } from '../../../src/api/contract/index.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders } from '../../test/people.ts';
import { DEFAULT_DISPLAY } from './module.ts';

const URL = '/v1/settings/whats-new';
const NOTHING: WhatsNewSettings = { seenVersion: null, autoOpenedVersion: null };

describe("What's new in the account", () => {
  let t: TestServer;
  let bea: { readonly id: string; readonly personal: string };

  beforeAll(async () => {
    t = await testServer();
    const personal = await addOrg(t.handle.db, 'Bea (personal)', true);
    bea = { id: await addPerson(t.handle.db, { name: 'Bea', orgs: [{ orgId: personal, role: 'owner' }] }), personal };
  });
  afterAll(async () => t.close());

  const as =
    (who: 'first' | 'bea') =>
    (method: 'GET' | 'PATCH', body?: unknown): Promise<LightMyRequestResponse> =>
      t.request(method, URL, {
        headers: who === 'first' ? personHeaders(LOCAL_USER_ID, LOCAL_ORG_ID) : personHeaders(bea.id, bea.personal),
        ...(body === undefined ? {} : { body }),
      });
  const read = async (who: 'first' | 'bea'): Promise<WhatsNewSettings> => {
    const answer = await as(who)('GET');
    expect(answer.statusCode, answer.body).toBe(200);
    return answer.json<WhatsNewSettings>();
  };

  it('answers nothing recorded for a new account, then what was recorded', async () => {
    expect(await read('first')).toEqual(NOTHING);
    const noop = await as('first')('PATCH', {});
    expect(noop.json()).toEqual(NOTHING);

    const recorded = await as('first')('PATCH', { seenVersion: '1.1.0' });
    expect(recorded.statusCode, recorded.body).toBe(200);
    expect(recorded.json()).toEqual({ seenVersion: '1.1.0', autoOpenedVersion: null });
    expect(await read('first')).toEqual({ seenVersion: '1.1.0', autoOpenedVersion: null });
  });

  it('keeps the newer version of each field: an older one changes nothing, a field left out stays', async () => {
    await as('first')('PATCH', { seenVersion: '1.3.0', autoOpenedVersion: '1.3.0' });
    const older = await as('first')('PATCH', { seenVersion: '1.2.0', autoOpenedVersion: '1.2.5' });
    expect(older.json()).toEqual({ seenVersion: '1.3.0', autoOpenedVersion: '1.3.0' });
    const one = await as('first')('PATCH', { autoOpenedVersion: '1.4.0-beta.1' });
    expect(one.json()).toEqual({ seenVersion: '1.3.0', autoOpenedVersion: '1.4.0-beta.1' });
    expect((await as('first')('PATCH', { autoOpenedVersion: '1.4.0' })).json()).toMatchObject({
      autoOpenedVersion: '1.4.0',
    });
    expect(await read('first')).toEqual({ seenVersion: '1.3.0', autoOpenedVersion: '1.4.0' });
  });

  it('refuses what is not a version, and leaves the record as it was', async () => {
    for (const body of [{ seenVersion: 'latest' }, { seenVersion: null }, { autoOpenedVersion: 3 }]) {
      expect((await as('first')('PATCH', body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await as('first')('PATCH', { seenVersion: `1.0.0-${'x'.repeat(80)}` })).statusCode).toBe(400);
    expect(await read('first')).toEqual({ seenVersion: '1.3.0', autoOpenedVersion: '1.4.0' });
  });

  it("is each person's own: Bea reads none of the first person's, and her writes are only hers", async () => {
    expect(await read('bea')).toEqual(NOTHING);
    // A body naming someone else changes nothing of theirs.
    const hers = await as('bea')('PATCH', { seenVersion: '0.9.0', userId: LOCAL_USER_ID, user_id: LOCAL_USER_ID });
    expect(hers.statusCode, hers.body).toBe(200);
    expect(hers.json()).toEqual({ seenVersion: '0.9.0', autoOpenedVersion: null });
    expect(await read('first')).toEqual({ seenVersion: '1.3.0', autoOpenedVersion: '1.4.0' });
    await as('bea')('PATCH', { seenVersion: '2.0.0', autoOpenedVersion: '2.0.0' });
    expect(await read('bea')).toEqual({ seenVersion: '2.0.0', autoOpenedVersion: '2.0.0' });
    expect(await read('first')).toEqual({ seenVersion: '1.3.0', autoOpenedVersion: '1.4.0' });
    // And the first person's changes never reach Bea's.
    await as('first')('PATCH', { seenVersion: '5.0.0' });
    expect(await read('bea')).toEqual({ seenVersion: '2.0.0', autoOpenedVersion: '2.0.0' });
  });

  it('shares the row with the other settings without touching them, and they leave it alone', async () => {
    const display = await t.request('GET', '/v1/settings/display', { headers: personHeaders(bea.id, bea.personal) });
    expect(display.json()).toEqual({ ...DEFAULT_DISPLAY, updatedAt: null });
    await t.request('PATCH', '/v1/settings/display', {
      headers: personHeaders(bea.id, bea.personal),
      body: { motion: 'reduce' },
    });
    expect(await read('bea')).toMatchObject({ autoOpenedVersion: '2.0.0' });
    await as('bea')('PATCH', { autoOpenedVersion: '2.1.0' });
    const after = await t.request('GET', '/v1/settings/display', { headers: personHeaders(bea.id, bea.personal) });
    expect(after.json()).toMatchObject({ motion: 'reduce' });
  });
});
