/**
 * Voice activity detection for hands-free voice mode: a small state machine over the microphone level (0…1), read a
 * few times a second. Speech starts once the level stays above `start` for `attackMs` (a cough or a click does not
 * count); it ends once the level stays below `stop` for `releaseMs` (a pause between words does not end it). The two
 * thresholds differ (hysteresis), so a level hovering near one never flickers. Pure and clock-driven: tests feed it
 * levels and times.
 */

export interface VadOptions {
  /** Level that starts speech. */
  readonly start: number;
  /** Level below which silence counts (lower than `start`). */
  readonly stop: number;
  readonly attackMs: number;
  readonly releaseMs: number;
}

export const DEFAULT_VAD: VadOptions = { start: 0.18, stop: 0.08, attackMs: 120, releaseMs: 800 };

export type VadEvent = 'speech-start' | 'speech-end' | null;

export interface Vad {
  /** Feeds one reading; answers the edge it crossed, if any. */
  next(level: number, now: number): VadEvent;
  readonly speaking: boolean;
  reset(): void;
}

export function createVad(options: VadOptions = DEFAULT_VAD): Vad {
  let speaking = false;
  /** When the level first crossed the threshold that would change the state (null: it has not). */
  let since: number | null = null;
  return {
    next(level, now) {
      const crossing = speaking ? level < options.stop : level >= options.start;
      if (!crossing) {
        since = null;
        return null;
      }
      since ??= now;
      if (now - since < (speaking ? options.releaseMs : options.attackMs)) return null;
      since = null;
      speaking = !speaking;
      return speaking ? 'speech-start' : 'speech-end';
    },
    get speaking() {
      return speaking;
    },
    reset() {
      speaking = false;
      since = null;
    },
  };
}
