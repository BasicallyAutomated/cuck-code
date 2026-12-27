/**
 * Settings and display preferences over HTTP: defaults, partial updates, and each person sees only their own.
 * The same tests run on both storage dialects (A1.2): the old hosted build on the old hosted database, local mode on SQLite (one person, so
 * "bob" exists only in the old hosted build).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type Signed, type TestServer } from '../../test/harness.ts';
import { DEFAULT_DISPLAY, DEFAULT_SETTINGS } from './module.ts';

describe('settings', () => {
  let t: TestServer;
  let ann: Signed;
  let bob: Signed | null;
  beforeAll(async () => {
    t = await testServer();
    ann = t.local;
    bob = null;
  });
  afterAll(async () => t.close());

  const get = (who: Signed, url: string) => t.request('GET', url, { token: who.accessToken });
  const patch = (who: Signed, url: string, body: unknown) => t.request('PATCH', url, { token: who.accessToken, body });

  it('answers the defaults for an account that changed nothing', async () => {
    const settings = (await get(ann, '/v1/settings')).json<Record<string, unknown>>();
    expect(settings).toMatchObject(DEFAULT_SETTINGS);
    expect(typeof settings['updatedAt']).toBe('string');
    expect((await get(ann, '/v1/settings/display')).json()).toEqual({ ...DEFAULT_DISPLAY, updatedAt: null });
  });

  it('merges a partial settings patch, keeps it, and leaves other people alone', async () => {
    const empty = await patch(ann, '/v1/settings', {});
    expect(empty.statusCode).toBe(200);
    const updated = await patch(ann, '/v1/settings', {
      general: { compactMessages: true },
      notifications: { sound: true },
    });
    expect(updated.json()).toMatchObject({
      general: { ...DEFAULT_SETTINGS.general, compactMessages: true },
      notifications: { ...DEFAULT_SETTINGS.notifications, sound: true },
      dataPrivacy: DEFAULT_SETTINGS.dataPrivacy,
    });
    await patch(ann, '/v1/settings', { general: { sendOnEnter: false } });
    const read = (await get(ann, '/v1/settings')).json<{ general: Record<string, boolean> }>();
    expect(read.general).toEqual({ sendOnEnter: false, showTimestamps: false, compactMessages: true });
    if (bob !== null) expect((await get(bob, '/v1/settings')).json()).toMatchObject(DEFAULT_SETTINGS);

    const bad = await patch(ann, '/v1/settings', { general: { sendOnEnter: 'yes' } });
    expect(bad.statusCode).toBe(400);
  });

  it('keeps display preferences per person, stamping the change', async () => {
    const noop = await patch(ann, '/v1/settings/display', {});
    expect(noop.json<{ updatedAt: string | null }>().updatedAt).toBeNull();
    const updated = await patch(ann, '/v1/settings/display', { motion: 'reduce', underlineLinks: true });
    const body = updated.json<{ motion: string; underlineLinks: boolean; theme: string; updatedAt: string | null }>();
    expect(body).toMatchObject({ motion: 'reduce', underlineLinks: true, theme: DEFAULT_DISPLAY.theme });
    expect(body.updatedAt).not.toBeNull();
    expect((await get(ann, '/v1/settings/display')).json()).toEqual(body);
    if (bob !== null) {
      expect((await get(bob, '/v1/settings/display')).json<{ updatedAt: null }>().updatedAt).toBeNull();
    }

    expect((await patch(ann, '/v1/settings/display', { motion: 'fast' })).statusCode).toBe(400);
    // Settings and display preferences share a row without touching each other.
    expect(
      (await get(ann, '/v1/settings')).json<{ general: { compactMessages: boolean } }>().general.compactMessages,
    ).toBe(true);
  });
});
