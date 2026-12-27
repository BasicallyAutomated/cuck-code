/** Hub API 2.1's wire rules alone (./remote.ts, ./events.ts, ./leases.ts); the live proof is verify-app-link-remote. */
import { describe, expect, it } from 'vitest';
import {
  APP_LINK_API_VERSION,
  APP_LINK_AUTO_MODEL,
  APP_LINK_CAPABILITIES,
  APP_LINK_MAX_TOOL_HOST_FRAME_BYTES,
  APP_LINK_REMOTE_OPS,
  AppLinkEventLog,
  agreedCapabilities,
  appLinkCompatibility,
  base64DecodedBytes,
  checkHubMachinesFrame,
  checkToolHostFrame,
  crewEventId,
  isAppLinkRemoteOp,
  levelWithin,
  parseRealtimeEventId,
  parseSessionEventId,
  realtimeEventId,
  sessionEventId,
} from './index.ts';

describe('hub API 2.1', () => {
  it('speaks 2.5, still links a 2.0, 2.1, 2.2, 2.3 or 2.4 hub, never a 1.x one', () => {
    expect(APP_LINK_API_VERSION).toBe('2.12');
    expect(appLinkCompatibility('2.0')).toEqual({ ok: true });
    expect(appLinkCompatibility('2.4')).toEqual({ ok: true });
    expect(appLinkCompatibility('2.3')).toEqual({ ok: true });
    expect(appLinkCompatibility('2.1')).toEqual({ ok: true });
    expect(appLinkCompatibility('2.2')).toEqual({ ok: true });
    expect(appLinkCompatibility('1.1')).toMatchObject({ ok: false, reason: 'major' });
    expect(APP_LINK_CAPABILITIES).toEqual(expect.arrayContaining(['api', 'events', 'hubMachines', 'leases']));
    // 2.2: offered only to a peer that offers them too (a 2.1 peer gets none: the handshake's intersection).
    expect(APP_LINK_CAPABILITIES).toEqual(
      expect.arrayContaining(['turnOptions', 'crewEvents', 'terminalInput', 'routing']),
    );
    expect(agreedCapabilities(APP_LINK_CAPABILITIES, ['api', 'events'])).toEqual(['api', 'events']);
  });

  it('names its remote ops; 2.0 ops and unknown ones are not remote ops', () => {
    expect(APP_LINK_REMOTE_OPS).toContain('api.call');
    expect(APP_LINK_REMOTE_OPS).toContain('tasks.handoff');
    expect(isAppLinkRemoteOp('sessions.steer')).toBe(true);
    expect(isAppLinkRemoteOp('projects.list')).toBe(false);
    expect(isAppLinkRemoteOp('shell.exec')).toBe(false);
    // 2.2's terminal ops are remote ops (answered `unsupported` without `terminalInput`).
    expect(isAppLinkRemoteOp('terminals.input')).toBe(true);
    expect(isAppLinkRemoteOp('terminals.resize')).toBe(true);
    expect(APP_LINK_AUTO_MODEL).toBe('auto');
  });

  it('event ids round-trip; a session id is never a realtime id', () => {
    expect(parseSessionEventId(sessionEventId('9b2f0c4e-0000-4000-8000-000000000001', 7))).toEqual({
      turnId: '9b2f0c4e-0000-4000-8000-000000000001',
      offset: 7,
    });
    expect(parseSessionEventId('turn:0')).toEqual({ turnId: 'turn', offset: 0 });
    expect(parseSessionEventId(realtimeEventId(3))).toBeNull();
    expect(parseSessionEventId('no-offset')).toBeNull();
    // 2.2: a crew event on the session topic reads as the turn event it follows.
    expect(crewEventId('turn', 4, 2)).toBe('turn:4+crew2');
    expect(parseSessionEventId(crewEventId('turn', 4, 2))).toEqual({ turnId: 'turn', offset: 4 });
    expect(parseSessionEventId('turn:4+crew')).toBeNull();
    expect(parseRealtimeEventId('rt:42')).toBe(42);
    expect(parseRealtimeEventId('turn:4')).toBeNull();
  });

  it("the hub's event log drops resends and names gaps", () => {
    const log = new AppLinkEventLog();
    const a = log.accept('s', [
      { id: 't:0', seq: 1, event: 'a' },
      { id: 't:1', seq: 2, event: 'b' },
    ]);
    expect(a.fresh.map((event) => event.id)).toEqual(['t:0', 't:1']);
    expect(log.lastId('s')).toBe('t:1');
    const b = log.accept('s', [
      { id: 't:1', seq: 2, event: 'b' },
      { id: 't:3', seq: 4, event: 'd' },
    ]);
    expect(b.duplicates).toEqual(['t:1']);
    expect(b.gaps).toEqual([[3, 4]]);
    expect(log.lastSeq('s')).toBe(4);
  });
});

describe('the L.20 contract (hubMachines, leases, relayed tool-host frames)', () => {
  const frame = (bytes: number, seq = 1) => ({
    type: 'toolHost',
    leaseId: 'lease-1',
    seq,
    frame: Buffer.alloc(bytes, 7).toString('base64'),
  });

  it('a relayed tool-host frame carries at most 64 KiB decoded, in order', () => {
    expect(base64DecodedBytes(Buffer.alloc(10).toString('base64'))).toBe(10);
    expect(checkToolHostFrame(frame(APP_LINK_MAX_TOOL_HOST_FRAME_BYTES), 0)).toEqual({ ok: true });
    expect(checkToolHostFrame(frame(APP_LINK_MAX_TOOL_HOST_FRAME_BYTES + 1), 0)).toMatchObject({ code: 'too-large' });
    expect(checkToolHostFrame(frame(10, 3), 1)).toMatchObject({ code: 'out-of-order' });
    expect(checkToolHostFrame({ ...frame(10), frame: 'not base64!' }, 0)).toMatchObject({ code: 'malformed' });
    expect(checkToolHostFrame({ ...frame(10), leaseId: '' }, 0)).toMatchObject({ code: 'malformed' });
  });

  it('a hubMachines frame is checked entry by entry; agent ids are unique', () => {
    const machine = {
      agentId: 'agent-1',
      name: 'Smallpi',
      platform: 'linux',
      online: true,
      maxLevel: 'full',
      routes: ['ssh', 'relay'],
      fingerprint: null,
    };
    const good = { type: 'hubMachines', at: new Date(0).toISOString(), machines: [machine] };
    expect(checkHubMachinesFrame(good)).toEqual({ ok: true });
    expect(checkHubMachinesFrame({ ...good, machines: [machine, machine] })).toMatchObject({ code: 'malformed' });
    const told = { ...machine, hostname: 'pi-den', os: 'linux aarch64', addresses: ['10.20.1.142'] };
    expect(checkHubMachinesFrame({ ...good, machines: [told] })).toEqual({ ok: true });
    expect(checkHubMachinesFrame({ ...good, machines: [{ ...told, addresses: [7] }] })).toMatchObject({
      code: 'malformed',
    });
    expect(checkHubMachinesFrame({ ...good, machines: [{ ...told, hostname: 'x'.repeat(81) }] })).toMatchObject({
      code: 'malformed',
    });
    expect(checkHubMachinesFrame({ ...good, machines: [{ ...machine, maxLevel: 'root' }] })).toMatchObject({
      code: 'malformed',
    });
    expect(checkHubMachinesFrame({ ...good, machines: [{ ...machine, routes: ['telnet'] }] })).toMatchObject({
      code: 'malformed',
    });
    expect(levelWithin('sandbox', 'full')).toBe(true);
    expect(levelWithin('full', 'direct')).toBe(false);
  });
});
