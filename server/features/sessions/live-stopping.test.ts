/**
 * A follow-up sent right after Stop is never refused (2026-12-13). The person's Stop of a Claude Code turn stops its main reply and keeps the turn open for its background
 * agents (`onPersonStop`), so the session still counted as answering and the next message met. Now such a turn reads as stopping, and the new message ends it and waits for it (`endBefore`).
 * Negative control: before, nothing marked a person-stopped turn, and the send route refused.
 */
import { describe, expect, it } from 'vitest';
import type { AppServices } from '../../core/module.ts';
import { LiveTurns } from './live.ts';

const OWNER = { userId: 'u', orgId: null };
const quiet = { warn: () => undefined } as unknown as AppServices['log'];
const world = () => {
  const live = new LiveTurns({ log: quiet, now: () => new Date() } as unknown as AppServices, () => Promise.resolve());
  const controller = live.open('run', 's1', OWNER);
  return { live, controller };
};

describe('a stopped turn and the next message', () => {
  it('a turn whose main reply the person stopped reads as stopping, and endBefore ends it', async () => {
    const { live, controller } = world();
    // The turn's own Stop (a Claude Code run whose background agents work on): the turn stays open.
    live.onPersonStop('run', () => true);
    expect(live.stopping('run')).toBe(false);
    expect(live.stopByPerson('run')).toBe(true);
    expect(controller.signal.aborted).toBe(false);
    expect(live.running('s1')).toBe('run');
    expect(live.stopping('run')).toBe(true);
    // The next message: the turn is cancelled, and once it ends the session is free.
    controller.signal.addEventListener('abort', () => {
      setTimeout(() => {
        live.end('run');
      }, 10);
    });
    expect(await live.endBefore('run', 2_000)).toBe(true);
    expect(controller.signal.aborted).toBe(true);
    expect(live.running('s1')).toBeNull();
  });

  it('a turn that is really answering is not stopping, and one that never ends gives up after the wait', async () => {
    const { live } = world();
    expect(live.stopping('run')).toBe(false);
    expect(await live.endBefore('run', 30)).toBe(false);
    expect(live.running('s1')).toBe('run');
  });
});
