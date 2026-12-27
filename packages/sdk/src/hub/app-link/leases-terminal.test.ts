/**
 * The L.20 interactive-terminal contract (cc232, ./leases.ts `lease.term.*`): what both sides check on what they
 * receive. A frame out of order, seen twice or over the 16 KiB chunk is refused; open and resize carry a sane size.
 */
import { describe, expect, it } from 'vitest';
import { APP_LINK_TERM_CHUNK_BYTES, checkLeaseTermDownFrame, checkLeaseTermUpItem } from './leases.ts';

const data = (bytes: number) => Buffer.alloc(bytes, 7).toString('base64');
const base = { leaseId: 'lease-1', termId: 'term-1' };

describe('lease terminals (cc232)', () => {
  it('opens at a size, echoes in order, resizes and exits with a status', () => {
    expect(checkLeaseTermUpItem({ type: 'lease.term.open', ...base, cols: 80, rows: 24 }, 0)).toEqual({ ok: true });
    expect(checkLeaseTermDownFrame({ type: 'lease.term', ...base, status: 'opened' }, 0)).toEqual({ ok: true });
    expect(checkLeaseTermUpItem({ type: 'lease.term.input', ...base, seq: 1, data: data(5) }, 0)).toEqual({ ok: true });
    expect(checkLeaseTermDownFrame({ type: 'lease.term.output', ...base, seq: 1, data: data(5) }, 0)).toEqual({
      ok: true,
    });
    expect(checkLeaseTermUpItem({ type: 'lease.term.resize', ...base, cols: 120, rows: 40 }, 1)).toEqual({ ok: true });
    expect(
      checkLeaseTermDownFrame({ type: 'lease.term.exit', ...base, exitCode: 3, exitSignal: null, reason: 'exited' }, 1),
    ).toEqual({ ok: true });
    expect(checkLeaseTermUpItem({ type: 'lease.term.close', ...base }, 1)).toEqual({ ok: true });
  });

  it('refuses out of order, twice, oversized, a bad size and a bad end', () => {
    expect(checkLeaseTermDownFrame({ type: 'lease.term.output', ...base, seq: 3, data: data(1) }, 1)).toMatchObject({
      ok: false,
      code: 'out-of-order',
    });
    expect(checkLeaseTermUpItem({ type: 'lease.term.input', ...base, seq: 1, data: data(1) }, 1)).toMatchObject({
      ok: false,
      code: 'out-of-order',
    });
    expect(
      checkLeaseTermDownFrame(
        { type: 'lease.term.output', ...base, seq: 1, data: data(APP_LINK_TERM_CHUNK_BYTES + 1) },
        0,
      ),
    ).toMatchObject({ ok: false, code: 'too-large' });
    expect(checkLeaseTermUpItem({ type: 'lease.term.open', ...base, cols: 0, rows: 24 }, 0)).toMatchObject({
      ok: false,
    });
    expect(checkLeaseTermUpItem({ type: 'lease.term.resize', ...base, cols: 80, rows: 5000 }, 0)).toMatchObject({
      ok: false,
    });
    expect(
      checkLeaseTermDownFrame({ type: 'lease.term.exit', ...base, exitCode: 1, exitSignal: null, reason: 'nope' }, 0),
    ).toMatchObject({ ok: false });
    expect(checkLeaseTermDownFrame({ type: 'lease.term', ...base, status: 'refused' }, 0)).toMatchObject({ ok: false });
    expect(
      checkLeaseTermDownFrame({ type: 'lease.term', leaseId: 'bad id!', termId: 't', status: 'opened' }, 0),
    ).toMatchObject({
      ok: false,
    });
  });
});
