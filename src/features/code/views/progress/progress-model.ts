/** The progress board's small pure helpers (A2b.18): how long ago, how full a bar is, which words a state takes. */
import type { ProgressCounts } from '../../../../api/contract/index.ts';

const MINUTE = 60_000;

export type Ago = { readonly unit: 'now' } | { readonly unit: 'minutes' | 'hours' | 'days'; readonly count: number };

/** How long before `now` something happened, in the largest whole unit; under a minute is "now". */
export function agoOf(then: string, now: string): Ago {
  const minutes = Math.floor((Date.parse(now) - Date.parse(then)) / MINUTE);
  if (!Number.isFinite(minutes) || minutes < 1) return { unit: 'now' };
  if (minutes < 120) return { unit: 'minutes', count: minutes };
  if (minutes < 48 * 60) return { unit: 'hours', count: Math.floor(minutes / 60) };
  return { unit: 'days', count: Math.floor(minutes / 1440) };
}

export const percentDone = (counts: ProgressCounts): number =>
  counts.total === 0 ? 0 : Math.round((counts.done / counts.total) * 100);

/** The states whose word the catalog has; anything else is shown as the server wrote it. */
export const KNOWN_STATES: ReadonlySet<string> = new Set([
  'online',
  'offline',
  'open',
  'done',
  'answered',
  'running',
  'queued',
  'idle',
  'active',
  'ready',
  'merged',
  'abandoned',
]);
export const KNOWN_STATUSES: ReadonlySet<string> = new Set(['active', 'ready', 'merged', 'abandoned']);
