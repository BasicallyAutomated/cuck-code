/**
 * A hub ending its own link (the `unlinked` frame: an admin revoked the install at the hub) goes here as an app-side
 * unlink goes (accounts phase 4b; ./runner.ts › handOverPrimary). The real engine with two stand-in hubs paired at once
 * (./testing/two-hubs.ts):
 *
 *   - hub B (not the primary) ends its link: B's link goes, hub A's stream is not touched (no reconnect);
 *   - hub A (the primary) ends its link: B takes over at once, reconnecting as the primary (it now offers what only the
 *     primary offers), and the single link's routes answer B. Before, B stayed connected with its old offer until its
 *     next reconnect, and the worker tunnels rode no link.
 *
 * Nothing ships as the primary's only (./seams.ts › primaryOnly, 2026-12-05), so this proof gives hub-linked
 * workers back to the primary to make the hand-over visible in B's offer.
 *
 * Mutant by hand (caught by the second case): `#wipe` without `handOverPrimary`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppLinkCapability } from '../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppLinkStatus } from '../../../src/api/contract/index.ts';
import { appLinkSeams, resetAppLinkSeams } from './seams.ts';
import { pairTwoHubs, until, type TwoHubs } from './testing/two-hubs.ts';

const OFFER: readonly AppLinkCapability[] = ['projects', 'rows', 'sessions', 'api', 'events', 'hostedUi', 'hubWorkers'];

describe('a hub ending its own link (accounts phase 4b)', () => {
  let t: TwoHubs;

  beforeAll(async () => {
    appLinkSeams.primaryOnly = () => new Set(['hubWorkers']);
    t = await pairTwoHubs({ prefix: 'hub-unlink-handover-', offer: OFFER });
  }, 60_000);
  afterAll(async () => {
    resetAppLinkSeams();
    await t.close();
  });

  it('hub B ends its link: B’s goes, hub A’s stream is untouched', async () => {
    const streamsA = t.hubA.streamsOpened.length;
    t.hubB.sendUnlinked();
    await until('B’s link gone', async () => (await t.links()).length === 1);
    expect((await t.links()).map((link) => link.linkId)).toEqual([t.idA]);
    expect(await t.linkOf(t.idA)).toMatchObject({ state: 'connected' });
    expect(t.hubA.streamsOpened.length).toBe(streamsA);
    expect(t.hubA.openStreams).toBe(1);
  });

  it('hub A (the primary) ends its link: B takes over at once as the primary', async () => {
    // B pairs again (a fresh link).
    const again = await t.call<AppLinkStatus>('POST', '/v1/app-link/pair', {
      hubUrl: t.hubB.url,
      code: t.hubB.issueCode(),
    });
    expect(again.status, JSON.stringify(again.json)).toBe(200);
    const idB = again.json.linkId ?? '';
    expect(idB).not.toBe(t.idA);
    await until('B connected', async () => (await t.linkOf(idB))?.state === 'connected' && t.hubB.openStreams === 1);
    // Not the primary yet: B does not have what only the primary offers.
    expect((await t.linkOf(idB))?.capabilities).not.toContain('hubWorkers');
    const streamsB = t.hubB.streamsOpened.length;
    t.hubA.sendUnlinked();
    await until('A’s link gone', async () => (await t.links()).length === 1);
    await until('B reconnected as the primary', async () => {
      const b = await t.linkOf(idB);
      return (
        t.hubB.streamsOpened.length > streamsB && b?.state === 'connected' && b.capabilities.includes('hubWorkers')
      );
    });
    expect((await t.call<AppLinkStatus>('GET', '/v1/app-link')).json.linkId).toBe(idB);
    expect(t.hubA.openStreams).toBe(0);
    expect(t.hubB.openStreams).toBe(1);
  });
});
