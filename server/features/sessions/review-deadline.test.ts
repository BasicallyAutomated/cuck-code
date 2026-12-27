import { describe, expect, it } from 'vitest';
import { spendSkippedReviewer } from './hosting.ts';
import { within } from './review-context.ts';

// 2026-11-26: a reply hung for good at "Checking with the reviewer" (a context read waited on AutoHUB with no deadline).
describe('a review never hangs a reply', () => {
  it('a reviewer that never answers escalates to the person after the deadline', async () => {
    const never = { review: () => new Promise<never>(() => undefined) };
    const verdict = await spendSkippedReviewer(never, 50).review({} as never, new AbortController().signal);
    expect(verdict).toMatchObject({ verdict: 'escalate' });
  });
  it('control: an answering reviewer is passed through', async () => {
    const ok = { review: () => Promise.resolve({ verdict: 'allow' as const, reason: 'fine' }) };
    const verdict = await spendSkippedReviewer(ok, 50).review({} as never, new AbortController().signal);
    expect(verdict).toMatchObject({ verdict: 'allow' });
  });
  it('a context piece that never answers falls back', async () => {
    expect(await within(new Promise<string>(() => undefined), 'fallback', 20)).toBe('fallback');
    expect(await within(Promise.resolve('real'), 'fallback', 20)).toBe('real');
    expect(await within(Promise.reject(new Error('boom')), 'fallback', 20)).toBe('fallback');
  });
});
