import { describe, expect, it } from 'vitest';
import type { AppServices } from '../../core/module.ts';
import { takeWake, WAKE_CAP, WAKE_WINDOW_MS } from './session-control.ts';

describe('the wake cap per pair of sessions', () => {
  it('allows WAKE_CAP wakes from one chat to another per window, per ordered pair', () => {
    let now = 1_000_000;
    const services = { now: () => new Date(now) } as unknown as AppServices;
    for (let n = 0; n < WAKE_CAP; n += 1) expect(takeWake(services, 'a', 'b')).toBeNull();
    expect(takeWake(services, 'a', 'b')).toContain(`already woke that one ${String(WAKE_CAP)} times`);
    // Another pair, and the other direction, have their own.
    expect(takeWake(services, 'a', 'c')).toBeNull();
    expect(takeWake(services, 'b', 'a')).toBeNull();
    now += WAKE_WINDOW_MS;
    expect(takeWake(services, 'a', 'b')).toBeNull();
  });
});
