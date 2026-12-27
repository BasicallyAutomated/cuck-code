/**
 * Starts the real-user Web Vitals (capability `metrics.webVitals`, production builds) after the first commit: the
 * observers (./web-vitals.ts, a lazy chunk: the entry does not carry them) report each metric through `report`,
 * by default the platform log hook (`web-vital` with name, value and rating: content-free). Native: plugin-log's
 * stdout and log file; web: silent in production. To forward them to a backend, pass a `report` that does
 * (docs/architecture/performance.md › Real-user metrics).
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { Platform } from '../../platform/index.ts';
import type { WebVital } from './web-vitals.ts';

export type WebVitalReporter = (vital: WebVital) => void;

/** The default sink: one structured log line per metric. */
export function logWebVital(platform: Pick<Platform, 'log'>): WebVitalReporter {
  return ({ name, value, rating }) => {
    platform.log('info', 'web-vital', { name, value, rating });
  };
}

/** Resolves to the stop function, or undefined when the capability is off (nothing loaded, nothing observed). */
export async function startWebVitals(
  report: WebVitalReporter,
  enabled: boolean = CAPABILITIES.metrics.webVitals && import.meta.env.PROD,
): Promise<(() => void) | undefined> {
  if (!enabled) return undefined;
  const { observeWebVitals } = await import('./web-vitals.ts');
  return observeWebVitals(report);
}
