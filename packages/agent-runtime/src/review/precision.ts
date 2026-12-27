/**
 * The reviewer's precision (A5.48; docs/architecture/code-review.md § Precision): of the findings the person decided
 * on, the share they confirmed. A finding the person dismisses lowers it; under the floor the reviewer raises its own
 * threshold, so a noisy reviewer sends back only its most severe findings until its precision recovers.
 *
 * The numbers come from the host (`PrecisionSource`: the server's code-review store, per project, over the latest
 * `PRECISION_WINDOW` decisions). Fewer than
 * `MIN_DECIDED` decisions say nothing yet: the reviewer runs at its lowest threshold.
 */
import type { ReviewFinding } from '../quality/ports.ts';

export type Severity = ReviewFinding['severity'];

/** Most severe first. */
export const SEVERITIES: readonly Severity[] = ['high', 'medium', 'low'];

const RANK: Readonly<Record<Severity, number>> = { high: 3, medium: 2, low: 1 };

export interface PrecisionStats {
  /** Findings the person confirmed (a real problem). */
  readonly confirmed: number;
  /** Findings the person dismissed (not a problem). */
  readonly dismissed: number;
}

/** The floor (the program's 80%), and the share under which only high findings are sent back. */
export const PRECISION_FLOOR = 0.8;
export const PRECISION_LOW = 0.6;
/** Below this many decisions the precision is not known. */
export const MIN_DECIDED = 5;
/**
 * The precision is counted over the latest this-many decided findings (one defect sent back and then filed again as
 * `repeated` counts once): an all-time count would keep an old noisy spell's floor in place long after the reviewer
 * improved, and under a high threshold there is little left to confirm that could lift it.
 */
export const PRECISION_WINDOW = 50;

export const NO_STATS: PrecisionStats = { confirmed: 0, dismissed: 0 };

/** The share confirmed, or null while fewer than `MIN_DECIDED` findings were decided. */
export function precisionOf(stats: PrecisionStats): number | null {
  const decided = stats.confirmed + stats.dismissed;
  if (decided < MIN_DECIDED) return null;
  return stats.confirmed / decided;
}

/** The least severe finding the reviewer still sends back: low at or above the floor, then medium, then high. */
export function thresholdFor(stats: PrecisionStats): Severity {
  const precision = precisionOf(stats);
  if (precision === null || precision >= PRECISION_FLOOR) return 'low';
  return precision >= PRECISION_LOW ? 'medium' : 'high';
}

/** Whether `finding` is at least as severe as `threshold`. */
export const meetsThreshold = (severity: Severity, threshold: Severity): boolean => RANK[severity] >= RANK[threshold];

/** Where a project's precision is read (the host's store). A source that fails reads as no stats (the low threshold). */
export interface PrecisionSource {
  read(projectId: string, signal: AbortSignal): Promise<PrecisionStats>;
}
