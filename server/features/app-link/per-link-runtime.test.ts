/**
 * Each paired hub's live parts are its own (accounts phase 4b; ./runner.ts, ./hosted-ui.ts, ./page-door.ts):
 *
 *  - one runner, one event relay, one set of game servers and one set of page tunnels per link (the first link's by
 *    default, as before), each tunnel's tag naming its link;
 *  - "Open this app inside AutoHUB" per link: off for hub B ends B's pages and B's offer of the page capabilities
 *    only; hub-linked workers are offered by every link;
 *  - the page door ends one link's pages and leaves the other's open.
 */
import { once } from 'node:events';
import { duplexPair } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testServer, type TestServer } from '../../test/harness.ts';
import { HubTunnels, type TunnelDoorPort } from '../machines/hub-tunnel.ts';
import type { TunnelTag } from '../machines/tunnel-door.ts';
import { relayFor } from './events.ts';
import { hostedUiOn, offeredCapabilities, pageTunnelsFor, setHostedUi } from './hosted-ui.ts';
import { gameServerLinkFor } from './ops/game-server.ts';
import { createPageDoor } from './page-door.ts';
import { APP_LINK_OFFERED, runnerFor } from './runner.ts';

const B = 'hub-b';

describe('each paired hub’s live parts are its own (accounts phase 4b)', () => {
  let t: TestServer;
  const services = () => t.built.services;

  beforeAll(async () => {
    t = await testServer();
  });
  afterAll(async () => {
    await setHostedUi(services(), true, B);
    await t.close();
  });

  it('one runner, relay, game servers and page tunnels per link; the first link’s by default', () => {
    expect(runnerFor(services(), B)).not.toBe(runnerFor(services()));
    expect(runnerFor(services(), B).linkId).toBe(B);
    expect(runnerFor(services()).linkId).toBe('link');
    expect(runnerFor(services(), 'link')).toBe(runnerFor(services()));
    expect(relayFor(services(), B)).not.toBe(relayFor(services()));
    expect(relayFor(services(), B).linkId).toBe(B);
    expect(gameServerLinkFor(services(), B)).not.toBe(gameServerLinkFor(services()));
    expect(pageTunnelsFor(services(), B)).not.toBe(pageTunnelsFor(services()));
  });

  it('a page tunnel’s tag names the link it came through (the hub cannot name another)', () => {
    const tags: TunnelTag[] = [];
    const door: TunnelDoorPort = {
      accept: (stream, tag) => {
        tags.push(tag);
        stream.destroy();
      },
    };
    const open = (linkId: string | undefined, tunnelId: string) => {
      const tunnels = new HubTunnels({
        kinds: 'page',
        ...(linkId === undefined ? {} : { linkId }),
        accepting: () => true,
        door: () => door,
        log: services().log,
      });
      tunnels.connect(() => Promise.resolve(), true);
      // A frame that tries to name a link of its own: only the instance's link counts.
      tunnels.onFrame({
        type: 'workerTunnel.open',
        tunnelId,
        agentId: 'page',
        kind: 'page',
        window: 65_536,
        viewer: { subject: 'sub-1', name: 'Ada', email: null },
        linkId: 'link',
      });
      tunnels.connect(null);
    };
    open(B, `wt_${'B'.repeat(22)}`);
    open(undefined, `wt_${'A'.repeat(22)}`);
    expect(tags.map((tag) => tag.linkId)).toEqual([B, undefined]);
    expect(tags[0]?.viewer?.subject).toBe('sub-1');
  });

  it('“Open this app inside AutoHUB” off for hub B: B’s offer loses the pages, the first link’s keeps them', async () => {
    await setHostedUi(services(), false, B);
    expect(hostedUiOn(services(), B)).toBe(false);
    expect(hostedUiOn(services())).toBe(true);
    const offerB = offeredCapabilities(services(), APP_LINK_OFFERED, B, false);
    const offerA = offeredCapabilities(services(), APP_LINK_OFFERED, 'link', true);
    expect(offerB).not.toContain('hostedUi');
    expect(offerB).not.toContain('hostedPreviews');
    expect(offerA).toContain('hostedUi');
    expect(offerA).toContain('hostedPreviews');
    // Hub-linked workers: every paired hub is offered them (2026-12-05).
    expect(offerA).toEqual(expect.arrayContaining(['hubWorkers', 'hubWorkerTunnel']));
    expect(offerB).toContain('hubWorkers');
    expect(offerB).toContain('hubWorkerTunnel');
    expect(offeredCapabilities(services(), APP_LINK_OFFERED, B, true)).toContain('hubWorkers');
    await setHostedUi(services(), true, B);
    expect(offeredCapabilities(services(), APP_LINK_OFFERED, B, false)).toContain('hostedUi');
  });

  it('the page door ends one link’s pages and leaves the other’s', async () => {
    const door = createPageDoor({ engineUrl: () => null, engineToken: 'token' });
    const open = (linkId?: string) => {
      const [client, server] = duplexPair();
      door.accept(server, {
        tunnelId: `wt_${(linkId ?? 'first').padEnd(22, 'x')}`,
        agentId: 'page',
        kind: 'page',
        ...(linkId === undefined ? {} : { linkId }),
      });
      return { client, server };
    };
    const first = open();
    const named = open('link');
    const other = open(B);
    expect(door.open).toBe(3);
    door.closeAll(B);
    expect(other.server.destroyed).toBe(true);
    expect(first.server.destroyed).toBe(false);
    expect(named.server.destroyed).toBe(false);
    // The count drops when the destroyed stream says it closed (on its next turn).
    if (door.open === 3) await once(other.server, 'close');
    expect(door.open).toBe(2);
    door.closeAll('link');
    expect(first.server.destroyed).toBe(true);
    expect(named.server.destroyed).toBe(true);
    door.closeAll();
  });
});
