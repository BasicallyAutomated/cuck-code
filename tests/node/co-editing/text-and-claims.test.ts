/**
 * A4g.9 unit proofs of the shared copy's pure parts: character positions through an edit, rebasing an edit written
 * against an older revision, claims anchored to characters that expire, and the supervisor's sharing policy.
 * NEGATIVE CONTROLS: a claim held by another agent refuses an overlapping one; an edit written against a revision
 * older than the kept history is refused instead of guessed.
 */
import { describe, expect, it } from 'vitest';
import { RegionClaims } from '../../../server/features/co-editing/claims.ts';
import { admit, MAX_AGENTS_PER_FILE, planSharing } from '../../../server/features/co-editing/sharing-policy.ts';
import {
  HISTORY_LIMIT,
  mapPosition,
  rebaseOp,
  SharedText,
  TextOpError,
} from '../../../server/features/co-editing/text.ts';

describe('shared text (A4g.9)', () => {
  it('maps a position through an insert before, at and after it', () => {
    const insert = { from: 4, to: 4, insert: 'abc' };
    expect(mapPosition(2, insert, 1)).toBe(2);
    expect(mapPosition(4, insert, -1)).toBe(4);
    expect(mapPosition(4, insert, 1)).toBe(7);
    expect(mapPosition(9, insert, -1)).toBe(12);
  });

  it('collapses a position inside a replaced range onto its edges', () => {
    const replace = { from: 2, to: 6, insert: 'x' };
    expect(mapPosition(4, replace, -1)).toBe(2);
    expect(mapPosition(4, replace, 1)).toBe(3);
    expect(mapPosition(8, replace, 1)).toBe(5);
  });

  it('rebases an edit written against an older revision onto the text as it is', () => {
    const text = new SharedText('hello world');
    text.apply({ from: 0, to: 0, insert: '>> ' }, 'ann');
    const bo = text.rebase({ from: 6, to: 11, insert: 'there' }, 0);
    text.apply(bo, 'bo');
    expect(text.text).toBe('>> hello there');
    expect(text.revision).toBe(2);
    expect(rebaseOp({ from: 3, to: 3, insert: 'z' }, { from: 3, to: 3, insert: 'yy' })).toEqual({
      from: 5,
      to: 5,
      insert: 'z',
    });
  });

  it('refuses a revision older than the kept history (NEGATIVE CONTROL)', () => {
    const text = new SharedText('');
    for (let i = 0; i <= HISTORY_LIMIT; i += 1) text.apply({ from: 0, to: 0, insert: 'a' }, 'ann');
    expect(() => text.rebase({ from: 0, to: 0, insert: 'b' }, 0)).toThrow(TextOpError);
    expect(() => text.apply({ from: 0, to: 99_999, insert: '' }, 'ann')).toThrow(TextOpError);
  });
});

describe('region claims (A4g.9)', () => {
  const doc = 'line one\nline two\nline three\n';

  it('keeps a claim on its text when another agent inserts above it', () => {
    let now = 0;
    const claims = new RegionClaims({ now: () => now });
    const start = doc.indexOf('line two');
    const held = claims.claim('bo', doc, { start, end: start + 8 }, 60_000, '');
    if (!held.ok) throw new Error('claim refused');
    const op = { from: 0, to: 0, insert: 'new\nlines\n' };
    const after = `${op.insert}${doc}`;
    claims.move(op, 'ann', doc, after);
    const region = claims.region(claims.get(held.claim.id) ?? held.claim, after);
    expect(after.slice(region.start, region.end)).toBe('line two');
    now = 1;
    expect(claims.list()).toHaveLength(1);
  });

  it('grows its owner’s claim at the end, never another agent’s', () => {
    const claims = new RegionClaims({ now: () => 0 });
    const held = claims.claim('bo', doc, { start: 0, end: 8 }, 60_000, '');
    if (!held.ok) throw new Error('claim refused');
    const own = { from: 8, to: 8, insert: '!' };
    const grown = `${doc.slice(0, 8)}!${doc.slice(8)}`;
    claims.move(own, 'bo', doc, grown);
    expect(claims.region(claims.get(held.claim.id) ?? held.claim, grown)).toEqual({ start: 0, end: 9 });
  });

  it('refuses an overlapping claim while it lives, and lets it go when it expires (NEGATIVE CONTROL first)', () => {
    let now = 0;
    const claims = new RegionClaims({ now: () => now });
    expect(claims.claim('ann', doc, { start: 0, end: 8 }, 5_000, '').ok).toBe(true);
    const refused = claims.claim('bo', doc, { start: 4, end: 12 }, 5_000, '');
    expect(refused.ok).toBe(false);
    now = 5_000;
    expect(claims.expire().map((c) => c.agentId)).toEqual(['ann']);
    expect(claims.claim('bo', doc, { start: 4, end: 12 }, 5_000, '').ok).toBe(true);
  });

  it('blocks an insert strictly inside another agent’s claim, not at its edges', () => {
    const claims = new RegionClaims({ now: () => 0 });
    claims.claim('ann', doc, { start: 9, end: 17 }, 5_000, '');
    expect(claims.blockedBy('bo', doc, 12, 12)?.agentId).toBe('ann');
    expect(claims.blockedBy('bo', doc, 9, 9)).toBeNull();
    expect(claims.blockedBy('bo', doc, 17, 17)).toBeNull();
    expect(claims.blockedBy('ann', doc, 12, 12)).toBeNull();
  });
});

describe('sharing policy (A4g.9)', () => {
  it('groups 2–3 parts of one feature per file and refuses the 4th', () => {
    const plan = planSharing([
      { agentId: 'a', featureId: 'f', files: ['x.ts', 'y.ts'] },
      { agentId: 'b', featureId: 'f', files: ['x.ts'] },
      { agentId: 'c', featureId: 'f', files: ['x.ts'] },
      { agentId: 'd', featureId: 'f', files: ['x.ts'] },
      { agentId: 'e', featureId: 'g', files: ['y.ts'] },
    ]);
    expect(plan.groups).toEqual([{ path: 'x.ts', featureId: 'f', agents: ['a', 'b', 'c'] }]);
    expect(plan.refused).toEqual([{ path: 'x.ts', agentId: 'd', reason: 'too_many' }]);
  });

  it('admits up to the cap, the same feature only', () => {
    const full = { featureId: 'f', agents: Array.from({ length: MAX_AGENTS_PER_FILE }, (_, i) => `a${String(i)}`) };
    expect(admit(full, 'f', 'late')).toMatchObject({ ok: false, reason: 'too_many' });
    expect(admit(full, 'f', 'a0')).toEqual({ ok: true });
    expect(admit({ featureId: 'f', agents: ['a'] }, 'g', 'b')).toMatchObject({ ok: false, reason: 'other_feature' });
    expect(admit(null, 'g', 'b')).toEqual({ ok: true });
  });
});
