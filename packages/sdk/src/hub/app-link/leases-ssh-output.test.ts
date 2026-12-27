/** 2.9 `lease.sshOutput` (./leases.ts): in order, at most 64 KiB, utf-8 or base64, and the capability that offers it. */
import { describe, expect, it } from 'vitest';
import { APP_LINK_CAPABILITIES, agreedCapabilities } from './index.ts';
import { APP_LINK_SSH_OUTPUT_FRAME_BYTES, checkLeaseSshOutputFrame } from './leases.ts';

const frame = (rest: Record<string, unknown> = {}) => ({
  type: 'lease.sshOutput',
  leaseId: 'lease-1',
  callId: 'call-1',
  stream: 'stdout',
  data: 'hello',
  seq: 1,
  ...rest,
});

describe('lease.sshOutput (2.9)', () => {
  it('accepts frames in sequence, text or base64', () => {
    expect(checkLeaseSshOutputFrame(frame(), 0)).toEqual({ ok: true });
    expect(checkLeaseSshOutputFrame(frame({ seq: 2, stream: 'stderr' }), 1)).toEqual({ ok: true });
    expect(
      checkLeaseSshOutputFrame(frame({ encoding: 'base64', data: Buffer.from('hi').toString('base64') }), 0),
    ).toEqual({ ok: true });
  });
  it('refuses out of order, twice, oversized, malformed', () => {
    expect(checkLeaseSshOutputFrame(frame({ seq: 3 }), 1)).toMatchObject({ ok: false, code: 'out-of-order' });
    expect(checkLeaseSshOutputFrame(frame(), 1)).toMatchObject({ ok: false, code: 'out-of-order' });
    expect(checkLeaseSshOutputFrame(frame({ data: 'x'.repeat(APP_LINK_SSH_OUTPUT_FRAME_BYTES + 1) }), 0)).toMatchObject(
      { ok: false, code: 'too-large' },
    );
    expect(checkLeaseSshOutputFrame(frame({ data: 'x'.repeat(APP_LINK_SSH_OUTPUT_FRAME_BYTES) }), 0)).toEqual({
      ok: true,
    });
    expect(checkLeaseSshOutputFrame(frame({ stream: 'both' }), 0)).toMatchObject({ ok: false, code: 'malformed' });
    expect(checkLeaseSshOutputFrame(frame({ encoding: 'base64', data: '!!!' }), 0)).toMatchObject({
      ok: false,
      code: 'malformed',
    });
    expect(checkLeaseSshOutputFrame(null, 0)).toMatchObject({ ok: false });
  });
  it('is a capability both sides must agree', () => {
    expect(APP_LINK_CAPABILITIES).toContain('sshOutputStream');
    const without = APP_LINK_CAPABILITIES.filter((cap) => cap !== 'sshOutputStream');
    expect(agreedCapabilities(APP_LINK_CAPABILITIES, without)).not.toContain('sshOutputStream');
  });
});
