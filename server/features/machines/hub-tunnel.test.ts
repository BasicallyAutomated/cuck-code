/**
 * The app's end of the worker tunnels (./hub-tunnel.ts) against a fake link and a fake door: what goes up, when, and
 * what closes a tunnel. The end-to-end proof (a real worker, TLS, the gateway's handlers) is verify-worker-tunnel.
 */
import type { Duplex } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  APP_LINK_WORKER_TUNNEL_FRAME_BYTES,
  APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
  APP_LINK_WORKER_TUNNEL_MAX_PER_AGENT,
  workerTunnelChunks,
  type AppLinkWorkerTunnelUpItem,
} from '../../../packages/sdk/src/hub/app-link/worker-tunnel.ts';
import { HubTunnels, QUEUED_PER_TUNNEL, QUEUED_TOTAL } from './hub-tunnel.ts';
import type { TunnelDoor, TunnelTag } from './tunnel-door.ts';

const id = (n: number): string => `wt_${String(n).padStart(22, 'A')}`;
const quiet = { debug: () => undefined, warn: () => undefined };

type Sender = (items: readonly AppLinkWorkerTunnelUpItem[]) => Promise<unknown>;

/** A link whose batches wait until `release` (each batch still counts as queued while it is in flight). */
function heldLink() {
  const sent: AppLinkWorkerTunnelUpItem[] = [];
  const held: (() => void)[] = [];
  const send: Sender = (items) =>
    new Promise<void>((resolve) => {
      held.push(() => {
        sent.push(...items);
        resolve();
      });
    });
  const release = () => {
    for (const go of held.splice(0)) go();
  };
  return { sent, send, release };
}

function setup(options: { accepting?: boolean; agreed?: boolean; send?: Sender } = {}) {
  const sent: AppLinkWorkerTunnelUpItem[] = [];
  const accepted: { stream: Duplex; tag: TunnelTag }[] = [];
  let accepting = options.accepting ?? true;
  const door: TunnelDoor = {
    // A door that never reads: what arrives stays buffered, so no credit goes back by itself.
    accept: (stream, tag) => accepted.push({ stream, tag }),
    closeAll: () => undefined,
    open: 0,
  };
  const tunnels = new HubTunnels({ accepting: () => accepting, door: () => door, log: quiet });
  tunnels.connect(
    options.send ??
      (async (items) => {
        sent.push(...items);
        await Promise.resolve();
      }),
    options.agreed ?? true,
  );
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  const open = (n: number, agentId = 'agent-1', window = APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW) => {
    tunnels.onFrame({ type: 'workerTunnel.open', tunnelId: id(n), agentId, kind: 'socket', window });
  };
  return {
    tunnels,
    sent,
    accepted,
    settle,
    open,
    setAccepting: (on: boolean) => (accepting = on),
  };
}

describe('HubTunnels', () => {
  it('opens a tunnel: `opened` with the app’s window, the stream handed to the door with its tag', async () => {
    const t = setup();
    t.open(1);
    await t.settle();
    expect(t.sent).toEqual([
      { type: 'workerTunnel.opened', tunnelId: id(1), window: APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW },
    ]);
    expect(t.accepted[0]?.tag).toEqual({ tunnelId: id(1), agentId: 'agent-1', kind: 'socket' });
  });

  it('without the capability agreed it neither acts nor answers', async () => {
    const t = setup({ agreed: false });
    t.open(1);
    await t.settle();
    expect(t.sent).toEqual([]);
    expect(t.accepted).toEqual([]);
  });

  it('Accept workers off refuses an open `not-accepting` and closes the open ones', async () => {
    const t = setup();
    t.open(1);
    t.setAccepting(false);
    t.open(2);
    t.tunnels.closeAll('not-accepting');
    await t.settle();
    expect(t.sent).toContainEqual({ type: 'workerTunnel.close', tunnelId: id(2), reason: 'not-accepting' });
    expect(t.sent).toContainEqual({ type: 'workerTunnel.close', tunnelId: id(1), reason: 'not-accepting' });
    expect(t.accepted).toHaveLength(1);
    expect(t.accepted[0]?.stream.destroyed).toBe(true);
  });

  it('refuses past the per-agent limit', async () => {
    const t = setup();
    for (let n = 1; n <= APP_LINK_WORKER_TUNNEL_MAX_PER_AGENT + 1; n += 1) t.open(n);
    t.open(99, 'agent-2');
    await t.settle();
    expect(t.sent).toContainEqual({
      type: 'workerTunnel.close',
      tunnelId: id(APP_LINK_WORKER_TUNNEL_MAX_PER_AGENT + 1),
      reason: 'limit',
    });
    expect(t.accepted.map((each) => each.tag.agentId).filter((agent) => agent === 'agent-2')).toHaveLength(1);
  });

  it('closes `protocol` on bytes past its grant (credit overrun), a seq gap and a grant past the window', async () => {
    const t = setup();
    t.open(1);
    const chunk = workerTunnelChunks(new Uint8Array(APP_LINK_WORKER_TUNNEL_FRAME_BYTES))[0] ?? '';
    const frames = APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW / APP_LINK_WORKER_TUNNEL_FRAME_BYTES;
    for (let seq = 1; seq <= frames + 1; seq += 1)
      t.tunnels.onFrame({ type: 'workerTunnel.data', tunnelId: id(1), seq, data: chunk });
    await t.settle();
    expect(t.sent).toContainEqual({ type: 'workerTunnel.close', tunnelId: id(1), reason: 'protocol' });

    t.open(2);
    t.tunnels.onFrame({ type: 'workerTunnel.data', tunnelId: id(2), seq: 2, data: 'AAEC' });
    t.open(3);
    t.tunnels.onFrame({ type: 'workerTunnel.credit', tunnelId: id(3), bytes: 2 * 1024 * 1024 });
    await t.settle();
    expect(t.sent).toContainEqual({ type: 'workerTunnel.close', tunnelId: id(2), reason: 'protocol' });
    expect(t.sent).toContainEqual({ type: 'workerTunnel.close', tunnelId: id(3), reason: 'protocol' });
  });

  it('never sends up past the agent’s grant, and sends the rest once it grants more', async () => {
    const t = setup();
    t.open(1, 'agent-1', 100 * 1024);
    await t.settle();
    const stream = t.accepted[0]?.stream;
    if (stream === undefined) throw new Error('no stream');
    stream.write(Buffer.alloc(300 * 1024, 7));
    await t.settle();
    const bytesOf = () =>
      t.sent
        .filter((item) => item.type === 'workerTunnel.data')
        .reduce((sum, item) => sum + Buffer.from(item.data, 'base64').byteLength, 0);
    expect(bytesOf()).toBe(100 * 1024);
    t.tunnels.onFrame({ type: 'workerTunnel.credit', tunnelId: id(1), bytes: 200 * 1024 });
    await t.settle();
    expect(bytesOf()).toBe(300 * 1024);
    const seqs = t.sent.flatMap((item) => (item.type === 'workerTunnel.data' ? [item.seq] : []));
    expect(seqs).toEqual(seqs.map((_, index) => index + 1));
  });

  it('a half-close each way forgets the tunnel without a close; a new stream closes the open ones `link`', async () => {
    const t = setup();
    t.open(1);
    t.open(2);
    await t.settle();
    const first = t.accepted[0]?.stream;
    first?.end();
    t.tunnels.onFrame({ type: 'workerTunnel.end', tunnelId: id(1) });
    first?.resume();
    await t.settle();
    expect(t.sent).toContainEqual({ type: 'workerTunnel.end', tunnelId: id(1) });
    expect(t.sent.some((item) => item.type === 'workerTunnel.close' && item.tunnelId === id(1))).toBe(false);
    expect(t.tunnels.open).toBe(1);
    t.tunnels.connect(null);
    expect(t.tunnels.open).toBe(0);
    expect(t.accepted[1]?.stream.destroyed).toBe(true);
  });

  it('a new stream closes every tunnel of the stream before `link`, and the new stream hears nothing of them', async () => {
    const t = setup();
    t.open(1);
    t.open(2);
    await t.settle();
    const after: AppLinkWorkerTunnelUpItem[] = [];
    t.tunnels.connect(async (items) => {
      after.push(...items);
      await Promise.resolve();
    }, true);
    await t.settle();
    expect(t.tunnels.open).toBe(0);
    expect(t.accepted.map((each) => each.stream.destroyed)).toEqual([true, true]);
    expect(after.filter((item) => item.tunnelId === id(1) || item.tunnelId === id(2))).toEqual([]);
  });

  it('keeps the queue bounded whatever the hub grants: per tunnel, and every tunnel together', async () => {
    const link = heldLink();
    const t = setup({ send: link.send });
    // One tunnel, a hub crediting over and over while nothing gets posted.
    t.open(1);
    await t.settle();
    t.accepted[0]?.stream.write(Buffer.alloc(8 * 1024 * 1024, 1));
    for (let round = 0; round < 3; round += 1) {
      t.tunnels.onFrame({ type: 'workerTunnel.credit', tunnelId: id(1), bytes: APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW });
      await t.settle();
      expect(t.tunnels.queuedBytes).toBeLessThanOrEqual(QUEUED_PER_TUNNEL);
    }
    // Forty tunnels (five agents) each writing 1 MiB with a full grant: together they stop at QUEUED_TOTAL.
    for (let n = 0; n < 40; n += 1) t.open(100 + n, `bulk-${String(n % 5)}`);
    await t.settle();
    for (const each of t.accepted.slice(1)) {
      each.stream.write(Buffer.alloc(1024 * 1024, 2));
      t.tunnels.onFrame({ type: 'workerTunnel.credit', tunnelId: each.tag.tunnelId, bytes: 512 * 1024 });
    }
    await t.settle();
    expect(t.tunnels.queuedBytes).toBeLessThanOrEqual(QUEUED_TOTAL);
    expect(t.tunnels.queuedBytes).toBeGreaterThan(QUEUED_TOTAL / 2);
    // Once batches go up, the waiting writes follow, in order.
    for (let round = 0; round < 200 && t.tunnels.queuedBytes > 0; round += 1) {
      link.release();
      await t.settle();
    }
    const delivered = (tunnelId: string) =>
      link.sent
        .filter((item) => item.type === 'workerTunnel.data' && item.tunnelId === tunnelId)
        .reduce(
          (sum, item) => sum + (item.type === 'workerTunnel.data' ? Buffer.from(item.data, 'base64').length : 0),
          0,
        );
    expect(delivered(id(100))).toBe(1024 * 1024);
    expect(delivered(id(139))).toBe(1024 * 1024);
  });

  it('a batch that did not go up closes the tunnels it named, told in the next batch', async () => {
    const sent: AppLinkWorkerTunnelUpItem[] = [];
    let calls = 0;
    const t = setup({
      send: async (items) => {
        calls += 1;
        if (calls === 1) throw new Error('the hub is gone for a moment');
        sent.push(...items);
        await Promise.resolve();
      },
    });
    t.open(1);
    await t.settle();
    expect(t.tunnels.open).toBe(0);
    expect(t.accepted[0]?.stream.destroyed).toBe(true);
    expect(sent).toContainEqual({ type: 'workerTunnel.close', tunnelId: id(1), reason: 'app' });
  });
});
