/**
 * What every paired hub is offered (accounts phase 4b; ./seams.ts › primaryOnly, ./hosted-ui.ts). The real engine with
 * two stand-in hubs paired at once (./testing/two-hubs.ts), each offering everything this app does, the rules as they
 * ship (no seam changed):
 *
 *   - hub B, not the primary, is offered staged publishes and the hub's credentials like hub A (each kept per link:
 *     verify-app-link-many-hub-cards, verify-app-link-many-credentials), and hub B's card decisions are taken;
 *   - nothing is the primary's only (2026-12-05): B is offered every capability A is, hub-linked workers and
 *     their tunnels, publishes and imports, and hub tools included.
 *
 * Mutants by hand (caught): the primary-only set of before (the first case), and the four of the interim (the second).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetAppLinkSeams } from './seams.ts';
import { APP_LINK_OFFERED } from './runner.ts';
import { pairTwoHubs, type TwoHubs } from './testing/two-hubs.ts';

describe('what every paired hub is offered (accounts phase 4b)', () => {
  let t: TwoHubs;

  beforeAll(async () => {
    t = await pairTwoHubs({ prefix: 'verify-app-link-many-offers-', offer: APP_LINK_OFFERED });
  }, 60_000);
  afterAll(async () => {
    resetAppLinkSeams();
    await t.close();
  });

  it('hub B is offered staged publishes and the hub’s credentials; its card decisions are answered', async () => {
    const offeredA = (await t.linkOf(t.idA))?.capabilities ?? [];
    const offeredB = (await t.linkOf(t.idB))?.capabilities ?? [];
    for (const capability of ['stagedPublish', 'hubCredentials'] as const) {
      expect(offeredA).toContain(capability);
      expect(offeredB).toContain(capability);
    }
    // A decision on a card this app does not hold: answered (nothing to do), no longer refused for being hub B's.
    const decided = await t.ask(t.hubB, {
      op: 'builds.stagedDecided',
      staged: {
        publishId: '00000000-0000-4000-8000-000000000001',
        state: 'discarded',
        decidedVia: 'hub',
        reason: null,
        build: null,
      },
    });
    expect(decided).toMatchObject({ ok: true });
  });

  it('hub B is offered every capability hub A is', async () => {
    const offeredA = (await t.linkOf(t.idA))?.capabilities ?? [];
    const offeredB = (await t.linkOf(t.idB))?.capabilities ?? [];
    for (const capability of ['hubWorkers', 'hubWorkerTunnel', 'transfers', 'hubTools'] as const)
      expect(offeredA).toContain(capability);
    expect([...offeredB].sort()).toEqual([...offeredA].sort());
  });
});
