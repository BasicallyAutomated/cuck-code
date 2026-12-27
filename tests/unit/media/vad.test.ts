/** Hands-free voice mode's voice activity detector: attack, release and hysteresis. */
import { describe, expect, it } from 'vitest';
import { createVad } from '../../../src/features/chat/voice/vad.ts';

const OPTIONS = { start: 0.2, stop: 0.1, attackMs: 100, releaseMs: 500 };

describe('voice activity detection', () => {
  it('starts after the level stays up for the attack, ends after it stays down for the release', () => {
    const vad = createVad(OPTIONS);
    expect(vad.next(0.5, 0)).toBeNull();
    expect(vad.next(0.5, 99)).toBeNull();
    expect(vad.next(0.5, 100)).toBe('speech-start');
    expect(vad.speaking).toBe(true);
    // A pause between words: shorter than the release.
    expect(vad.next(0.05, 200)).toBeNull();
    expect(vad.next(0.5, 400)).toBeNull();
    expect(vad.next(0.05, 500)).toBeNull();
    expect(vad.next(0.05, 1_000)).toBe('speech-end');
    expect(vad.speaking).toBe(false);
  });

  it('a click does not start speech, and a level between the thresholds keeps the state (hysteresis)', () => {
    const vad = createVad(OPTIONS);
    expect(vad.next(0.9, 0)).toBeNull();
    expect(vad.next(0.0, 50)).toBeNull();
    expect(vad.next(0.9, 60)).toBeNull();
    expect(vad.next(0.9, 159)).toBeNull();
    expect(vad.next(0.9, 160)).toBe('speech-start');
    expect(vad.next(0.15, 2_000)).toBeNull();
    expect(vad.next(0.15, 9_000)).toBeNull();
    expect(vad.speaking).toBe(true);
    vad.reset();
    expect(vad.speaking).toBe(false);
  });
});
