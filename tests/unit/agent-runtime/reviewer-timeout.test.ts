/**
 * How long Auto mode's reviewer has (2026-12-11). The reviewer runs on the chat's own model (Kimi K3.1 Pro there): its reviews took 6 s
 * on average and up to 19.9 s, and every one past 20 s went to the person as a card, while the server gives a review 90
 * s (server/features/sessions/hosting.ts › REVIEW_DEADLINE_MS). One limit: a slow review is waited for up to it.
 */
import { describe, expect, it } from 'vitest';
import { askReviewer, REVIEWER_TIMEOUT_MS, type ReviewerPort, type ReviewRequest } from '@cuckcode/agent-runtime';
import { manualClock } from '@cuckcode/agent-runtime/testing';
import { REVIEW_DEADLINE_MS } from '../../../server/features/sessions/hosting.ts';

const request = {
  action: { tool: 'proc.spawn', effect: 'execute', target: 'grep -n x a.ts' },
} as unknown as ReviewRequest;

/** A reviewer that answers `allow` after `ms` on the clock. */
function slowReviewer(clock: ReturnType<typeof manualClock>, ms: number): ReviewerPort {
  return {
    review: async (_request, signal) => {
      await clock.sleep(ms, signal);
      return { verdict: 'allow', reason: 'a read' };
    },
  };
}

describe('the reviewer’s time', () => {
  it('waits for a review that takes 30 s instead of sending it to the person', async () => {
    const clock = manualClock();
    const answer = askReviewer(slowReviewer(clock, 30_000), request, clock, new AbortController().signal);
    clock.advance(30_000);
    expect(await answer).toEqual({ verdict: 'allow' });
  });

  it('is the server’s review deadline: one limit, not a shorter one cutting in first', () => {
    expect(REVIEWER_TIMEOUT_MS).toBe(REVIEW_DEADLINE_MS);
  });

  it('still sends a review that never answers to the person, at the limit', async () => {
    const clock = manualClock();
    const answer = askReviewer(
      slowReviewer(clock, 10 * REVIEWER_TIMEOUT_MS),
      request,
      clock,
      new AbortController().signal,
    );
    clock.advance(REVIEWER_TIMEOUT_MS);
    expect(await answer).toEqual({ verdict: 'escalate', reason: 'the reviewer did not answer in time' });
  });
});
