import { describe, expect, it } from 'vitest';
import {
  APP_LINK_CAPABILITIES,
  APP_LINK_HUB_WORKER_CODE_TTL_MS,
  APP_LINK_HUB_WORKER_MAX_STATUS,
  APP_LINK_HUB_WORKER_OPS,
  isAppLinkHubWorkerOp,
  isAppLinkRemoteOp,
  parseHubWorkerPairingCode,
  parseHubWorkersRequest,
  parseHubWorkersStatus,
} from './index.ts';

const FINGERPRINT = Array.from({ length: 32 }, () => 'AB').join(':');

describe('hub-linked workers: the contract', () => {
  it('is its own capability, its ops are not the remote’s, and a code lives at most fifteen minutes', () => {
    expect(APP_LINK_CAPABILITIES).toContain('hubWorkers');
    for (const op of APP_LINK_HUB_WORKER_OPS) {
      expect(isAppLinkHubWorkerOp(op)).toBe(true);
      expect(isAppLinkRemoteOp(op)).toBe(false);
    }
    expect(isAppLinkHubWorkerOp('machines.list')).toBe(false);
    expect(APP_LINK_HUB_WORKER_CODE_TTL_MS).toBeLessThanOrEqual(15 * 60 * 1000);
  });
});

describe('parseHubWorkersRequest (the app checks every request before acting)', () => {
  it('takes each op in its exact shape', () => {
    expect(
      parseHubWorkersRequest({
        op: 'workers.pairingCode',
        autohubDeviceId: 'cm3abc_01',
        hostname: ' render-1 ',
        os: 'linux',
      }),
    ).toEqual({ op: 'workers.pairingCode', autohubDeviceId: 'cm3abc_01', hostname: 'render-1', os: 'linux' });
    expect(parseHubWorkersRequest({ op: 'workers.pairingCode', autohubDeviceId: 'a:b.c-d', hostname: 'PC' })).toEqual({
      op: 'workers.pairingCode',
      autohubDeviceId: 'a:b.c-d',
      hostname: 'PC',
    });
    expect(parseHubWorkersRequest({ op: 'workers.status', autohubDeviceIds: ['a', 'b'] })).toEqual({
      op: 'workers.status',
      autohubDeviceIds: ['a', 'b'],
    });
    expect(parseHubWorkersRequest({ op: 'workers.status', autohubDeviceIds: [] })).not.toBeNull();
    expect(parseHubWorkersRequest({ op: 'workers.stop' })).toEqual({ op: 'workers.stop' });
    expect(parseHubWorkersRequest({ op: 'workers.resume' })).toEqual({ op: 'workers.resume' });
  });

  it.each([
    ['not an object', 'workers.stop'],
    ['an unknown op', { op: 'workers.revokeAll' }],
    ['an extra key', { op: 'workers.stop', all: true }],
    [
      'a code request with a key of its own',
      { op: 'workers.pairingCode', autohubDeviceId: 'a', hostname: 'h', code: 'X' },
    ],
    ['a missing id', { op: 'workers.pairingCode', hostname: 'h' }],
    ['an id with a slash', { op: 'workers.pairingCode', autohubDeviceId: 'a/b', hostname: 'h' }],
    ['an id too long', { op: 'workers.pairingCode', autohubDeviceId: 'a'.repeat(129), hostname: 'h' }],
    ['an empty hostname', { op: 'workers.pairingCode', autohubDeviceId: 'a', hostname: '   ' }],
    ['a hostname too long', { op: 'workers.pairingCode', autohubDeviceId: 'a', hostname: 'h'.repeat(81) }],
    ['a hostname with a control character', { op: 'workers.pairingCode', autohubDeviceId: 'a', hostname: 'pc\nx' }],
    ['an unknown platform', { op: 'workers.pairingCode', autohubDeviceId: 'a', hostname: 'h', os: 'darwin' }],
    ['ids that are not a list', { op: 'workers.status', autohubDeviceIds: 'a' }],
    ['a repeated id', { op: 'workers.status', autohubDeviceIds: ['a', 'a'] }],
    ['a bad id in the list', { op: 'workers.status', autohubDeviceIds: ['a', ''] }],
    [
      'too many ids',
      {
        op: 'workers.status',
        autohubDeviceIds: Array.from({ length: APP_LINK_HUB_WORKER_MAX_STATUS + 1 }, (_, n) => `a${String(n)}`),
      },
    ],
  ])('refuses %s', (_why, value) => {
    expect(parseHubWorkersRequest(value)).toBeNull();
  });
});

describe('the hub checks the app’s answers', () => {
  const code = {
    code: 'ABCD2345',
    expiresAt: '2026-11-21T20:00:00.000Z',
    serverUrl: 'https://10.20.12.6:41817',
    fingerprint: FINGERPRINT,
  };

  it('takes a well-formed pairing code and refuses anything else', () => {
    expect(parseHubWorkerPairingCode(code)).toEqual(code);
    expect(parseHubWorkerPairingCode({ ...code, code: 'abcd2345' })).toBeNull();
    expect(parseHubWorkerPairingCode({ ...code, code: 'ABCDI345' })).toBeNull();
    expect(parseHubWorkerPairingCode({ ...code, serverUrl: 'http://10.20.12.6:41817' })).toBeNull();
    expect(parseHubWorkerPairingCode({ ...code, serverUrl: 'https://user:pw@host:1' })).toBeNull();
    expect(parseHubWorkerPairingCode({ ...code, serverUrl: 'not a url' })).toBeNull();
    expect(parseHubWorkerPairingCode({ ...code, fingerprint: 'AB:CD' })).toBeNull();
    expect(parseHubWorkerPairingCode({ ...code, expiresAt: 'soon' })).toBeNull();
    expect(parseHubWorkerPairingCode({ ...code, extra: 1 })).toBeNull();
  });

  it('takes a status answer only with one entry per id asked, in order', () => {
    const answer = {
      stopped: false,
      devices: [
        { autohubDeviceId: 'a', state: 'connected', machineId: 'hub-1234', lastSeen: '2026-11-21T19:00:00.000Z' },
        { autohubDeviceId: 'b', state: 'refused', reason: 'revoked', machineId: 'm_0123456789abcdef0123' },
        { autohubDeviceId: 'c', state: 'not_paired' },
      ],
    };
    expect(parseHubWorkersStatus(answer, ['a', 'b', 'c'])).toEqual(answer);
    expect(parseHubWorkersStatus(answer, ['a', 'c', 'b'])).toBeNull();
    expect(parseHubWorkersStatus(answer, ['a', 'b'])).toBeNull();
    expect(parseHubWorkersStatus({ ...answer, stopped: 'no' }, ['a', 'b', 'c'])).toBeNull();
    const bad = (entry: Record<string, unknown>) =>
      parseHubWorkersStatus({ stopped: true, devices: [{ autohubDeviceId: 'a', state: 'offline', ...entry }] }, ['a']);
    expect(bad({})).not.toBeNull();
    expect(bad({ state: 'online' })).toBeNull();
    expect(bad({ reason: 'because' })).toBeNull();
    expect(bad({ machineId: 'x' })).toBeNull();
    expect(bad({ lastSeen: 'yesterday' })).toBeNull();
    expect(bad({ code: 'ABCD2345' })).toBeNull();
  });
});
