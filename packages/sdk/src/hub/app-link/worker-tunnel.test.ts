import { describe, expect, it } from 'vitest';
import {
  APP_LINK_API_VERSION,
  APP_LINK_CAPABILITIES,
  APP_LINK_WORKER_TUNNEL_FRAME_BYTES,
  APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
  APP_LINK_WORKER_TUNNEL_MAX_WINDOW,
  agreedCapabilities,
  checkWorkerTunnelDownFrame,
  checkWorkerTunnelUpItem,
  isViaHubUrl,
  isWorkerTunnelFrameType,
  isWorkerTunnelId,
  newWorkerTunnelId,
  parseHubWorkerPairingCode,
  viaHubUrl,
  workerTunnelBytes,
  workerTunnelChunks,
  WorkerTunnelAllowance,
} from './index.ts';

const ID = 'wt_AAAAAAAAAAAAAAAAAAAAAA';
const FINGERPRINT = Array.from({ length: 32 }, (_, index) => (index === 0 ? '0F' : 'AB')).join(':');

describe('hub API 2.4: off-LAN workers through the hub (the contract)', () => {
  it('arrived in 2.4, after stagedPublish, and a 2.3 peer agrees none of it', () => {
    expect(APP_LINK_API_VERSION).toBe('2.12');
    expect(APP_LINK_CAPABILITIES.indexOf('hubWorkerTunnel')).toBe(APP_LINK_CAPABILITIES.indexOf('stagedPublish') + 1);
    const twoThree = APP_LINK_CAPABILITIES.filter((cap) => cap !== 'hubWorkerTunnel');
    expect(agreedCapabilities(APP_LINK_CAPABILITIES, twoThree)).not.toContain('hubWorkerTunnel');
  });

  it('tunnel ids are wt_ + 128 random bits', () => {
    const made = new Set(Array.from({ length: 50 }, () => newWorkerTunnelId()));
    expect(made.size).toBe(50);
    for (const id of made) expect(isWorkerTunnelId(id)).toBe(true);
    expect(isWorkerTunnelId('wt_short')).toBe(false);
    expect(isWorkerTunnelId(`gs_${'A'.repeat(22)}`)).toBe(false);
  });

  it('knows its six frame types and no other', () => {
    for (const type of ['open', 'opened', 'data', 'credit', 'end', 'close'])
      expect(isWorkerTunnelFrameType(`workerTunnel.${type}`)).toBe(true);
    expect(isWorkerTunnelFrameType('gameServer.data')).toBe(false);
    expect(isWorkerTunnelFrameType(7)).toBe(false);
  });
});

describe('the checkers (null: drop the frame, close that tunnel protocol)', () => {
  it('take each shape, keeping only their known fields', () => {
    expect(
      checkWorkerTunnelDownFrame({
        type: 'workerTunnel.open',
        tunnelId: ID,
        agentId: 'cm-agent_1',
        kind: 'socket',
        window: APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
        extra: 'a newer minor',
      }),
    ).toEqual({ type: 'workerTunnel.open', tunnelId: ID, agentId: 'cm-agent_1', kind: 'socket', window: 524288 });
    expect(checkWorkerTunnelUpItem({ type: 'workerTunnel.opened', tunnelId: ID, window: 1 })).toEqual({
      type: 'workerTunnel.opened',
      tunnelId: ID,
      window: 1,
    });
    for (const check of [checkWorkerTunnelDownFrame, checkWorkerTunnelUpItem]) {
      expect(check({ type: 'workerTunnel.data', tunnelId: ID, seq: 1, data: 'AAEC' })).toMatchObject({ seq: 1 });
      expect(check({ type: 'workerTunnel.credit', tunnelId: ID, bytes: 65536 })).toMatchObject({ bytes: 65536 });
      expect(check({ type: 'workerTunnel.end', tunnelId: ID })).toEqual({ type: 'workerTunnel.end', tunnelId: ID });
      expect(check({ type: 'workerTunnel.close', tunnelId: ID, reason: 'not-accepting' })).toMatchObject({
        reason: 'not-accepting',
      });
    }
  });

  it.each([
    [
      'an open going up',
      checkWorkerTunnelUpItem,
      { type: 'workerTunnel.open', tunnelId: ID, agentId: 'a', kind: 'socket', window: 1 },
    ],
    ['an opened coming down', checkWorkerTunnelDownFrame, { type: 'workerTunnel.opened', tunnelId: ID, window: 1 }],
    ['a bad id', checkWorkerTunnelDownFrame, { type: 'workerTunnel.end', tunnelId: 'wt_x' }],
    [
      'an unknown kind',
      checkWorkerTunnelDownFrame,
      { type: 'workerTunnel.open', tunnelId: ID, agentId: 'a', kind: 'ssh', window: 1 },
    ],
    [
      'a bad agent id',
      checkWorkerTunnelDownFrame,
      { type: 'workerTunnel.open', tunnelId: ID, agentId: 'a b', kind: 'socket', window: 1 },
    ],
    [
      'a window past the most',
      checkWorkerTunnelDownFrame,
      {
        type: 'workerTunnel.open',
        tunnelId: ID,
        agentId: 'a',
        kind: 'socket',
        window: APP_LINK_WORKER_TUNNEL_MAX_WINDOW + 1,
      },
    ],
    ['a zero credit', checkWorkerTunnelUpItem, { type: 'workerTunnel.credit', tunnelId: ID, bytes: 0 }],
    ['seq 0', checkWorkerTunnelUpItem, { type: 'workerTunnel.data', tunnelId: ID, seq: 0, data: 'AAEC' }],
    ['empty data', checkWorkerTunnelUpItem, { type: 'workerTunnel.data', tunnelId: ID, seq: 1, data: '' }],
    ['not base64', checkWorkerTunnelUpItem, { type: 'workerTunnel.data', tunnelId: ID, seq: 1, data: 'A$C=' }],
    ['an unknown reason', checkWorkerTunnelUpItem, { type: 'workerTunnel.close', tunnelId: ID, reason: 'because' }],
  ])('refuse %s', (_name, check, value) => {
    expect(check(value)).toBeNull();
  });

  it('refuse data past 64 KiB, take exactly 64 KiB', () => {
    const [max = ''] = workerTunnelChunks(new Uint8Array(APP_LINK_WORKER_TUNNEL_FRAME_BYTES));
    expect(checkWorkerTunnelUpItem({ type: 'workerTunnel.data', tunnelId: ID, seq: 1, data: max })).not.toBeNull();
    const over = Buffer.alloc(APP_LINK_WORKER_TUNNEL_FRAME_BYTES + 1).toString('base64');
    expect(checkWorkerTunnelUpItem({ type: 'workerTunnel.data', tunnelId: ID, seq: 1, data: over })).toBeNull();
  });
});

describe('bytes, windows and the hub-only URL', () => {
  it('chunks round-trip, each at most 64 KiB', () => {
    const bytes = new Uint8Array(200 * 1024).map((_, index) => index % 251);
    const chunks = workerTunnelChunks(bytes);
    expect(chunks).toHaveLength(4);
    const back = Buffer.concat(chunks.map((chunk) => workerTunnelBytes(chunk)));
    expect(back.equals(Buffer.from(bytes))).toBe(true);
  });

  it('an allowance refuses bytes past it and a grant past the window', () => {
    const allowance = new WorkerTunnelAllowance(APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW);
    expect(allowance.spend(APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW)).toBe(true);
    expect(allowance.spend(1)).toBe(false);
    expect(allowance.credit(APP_LINK_WORKER_TUNNEL_MAX_WINDOW)).toBe(true);
    expect(allowance.credit(1)).toBe(false);
    expect(allowance.remaining).toBe(APP_LINK_WORKER_TUNNEL_MAX_WINDOW);
  });

  it('the hub-only URL is the fingerprint’s first 16 hex under .via-hub.invalid', () => {
    const url = viaHubUrl(FINGERPRINT);
    expect(url).toBe('https://0fababababababab.via-hub.invalid');
    expect(isViaHubUrl(url)).toBe(true);
    expect(isViaHubUrl(url, FINGERPRINT)).toBe(true);
    expect(isViaHubUrl(url, 'ab'.repeat(32))).toBe(false);
    expect(isViaHubUrl('https://10.20.12.6:47802')).toBe(false);
    expect(() => viaHubUrl('nope')).toThrow(TypeError);
  });
});

describe('workers.pairingCode routes (2.4 only)', () => {
  const base = { code: 'ABCDEFGH', expiresAt: '2026-11-23T12:10:00.000Z', fingerprint: FINGERPRINT };
  const lan = { ...base, serverUrl: 'https://10.20.12.6:47802' };
  const hub = { ...base, serverUrl: viaHubUrl(FINGERPRINT) };

  it('a 2.3 hub refuses any routes (its parser is strict), and reads today’s answer as before', () => {
    expect(parseHubWorkerPairingCode(lan)).toEqual(lan);
    expect(parseHubWorkerPairingCode({ ...lan, routes: ['lan', 'hub'] })).toBeNull();
  });

  it('a 2.4 hub takes lan+hub with a network URL and hub alone only with the hub-only URL of that pin', () => {
    const tunnel = { tunnel: true };
    expect(parseHubWorkerPairingCode({ ...lan, routes: ['lan', 'hub'] }, tunnel)).toEqual({
      ...lan,
      routes: ['lan', 'hub'],
    });
    expect(parseHubWorkerPairingCode({ ...hub, routes: ['hub'] }, tunnel)).toEqual({ ...hub, routes: ['hub'] });
    expect(parseHubWorkerPairingCode(lan, tunnel)).toEqual(lan);
    expect(parseHubWorkerPairingCode({ ...lan, routes: ['hub'] }, tunnel)).toBeNull();
    expect(parseHubWorkerPairingCode({ ...hub, routes: ['lan', 'hub'] }, tunnel)).toBeNull();
    expect(
      parseHubWorkerPairingCode({ ...hub, serverUrl: viaHubUrl('ab'.repeat(32)), routes: ['hub'] }, tunnel),
    ).toBeNull();
    expect(parseHubWorkerPairingCode({ ...lan, routes: ['lan', 'lan'] }, tunnel)).toBeNull();
    expect(parseHubWorkerPairingCode({ ...lan, routes: [] }, tunnel)).toBeNull();
    expect(parseHubWorkerPairingCode({ ...lan, routes: ['wan'] }, tunnel)).toBeNull();
  });
});
