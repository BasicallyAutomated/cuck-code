/** Fill thresholds shared by UsageRing (its ink) and ContextMeter (its words). */
import type { Tone } from '../types.ts';

/** From this share a gauge warns. */
export const WARN_AT = 0.8;
/** From this share it is in the danger ink. */
export const DANGER_AT = 0.95;

/** The tone a share (0–1) earns. */
export function usageTone(share: number): Tone {
  if (share >= DANGER_AT) return 'danger';
  if (share >= WARN_AT) return 'warning';
  return 'accent';
}
