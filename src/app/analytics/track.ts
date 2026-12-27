/**
 * Product analytics (capability `analytics.events`): `track(event, props)` over the typed catalog (./catalog.ts)
 * into ONE sink. Consent gates everything: until the user has said yes (`setAnalyticsConsent('granted')`, the hook
 * a consent banner flips), `track()` drops the event — nothing is queued, nothing is sent later.
 *
 * The sink: `logSink(platform)` by default (installed by AnalyticsHost): one content-free `Platform.log` line per
 * event (`analytics name=… …`): plugin-log in the native app, the console in dev, silent on the web in
 * production. A vendor plugs in with `setAnalyticsSink(sink)` (docs/recipes/wire-an-analytics-vendor.md); no vendor
 * code ships with the template.
 *
 * Off (`analytics.events` false): `track()` returns at once (the build drops the rest) and consent is never read.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { Platform } from '../../platform/index.ts';
import type { AnalyticsEventName, AnalyticsEvents } from './catalog.ts';
import { analyticsConsent } from './consent.ts';

/** Where events go after consent. `flush` (optional) runs when consent is withdrawn or the app hides. */
export interface AnalyticsSink {
  readonly send: <E extends AnalyticsEventName>(event: E, props: AnalyticsEvents[E]) => void;
  readonly reset?: () => void;
}

export interface TrackedEvent {
  readonly event: AnalyticsEventName;
  readonly props: Readonly<Record<string, string | number | boolean>>;
  readonly at: number;
}

let sink: AnalyticsSink | null = null;
const recent: TrackedEvent[] = [];
const RECENT_MAX = 50;
const listeners = new Set<() => void>();

/** Installs the sink (one at a time; the last call wins). Returns a function that removes it. */
export function setAnalyticsSink(next: AnalyticsSink): () => void {
  sink = next;
  return () => {
    if (sink === next) sink = null;
  };
}

/** The default sink: one structured, content-free log line per event through the platform adapter. */
export function logSink(platform: Pick<Platform, 'log'>): AnalyticsSink {
  return {
    send: (event, props) => {
      platform.log('info', 'analytics', {
        name: event,
        ...(props as Readonly<Record<string, string | number | boolean>>),
      });
    },
  };
}

/** Records a product event, if analytics is built in and the user has consented. */
export function track<E extends AnalyticsEventName>(event: E, props: AnalyticsEvents[E]): void {
  if (!CAPABILITIES.analytics.events) return;
  if (analyticsConsent.get() !== 'granted') return;
  sink?.send(event, props);
  if (__DEV_SURFACES__) {
    recent.unshift({ event, props, at: Date.now() });
    recent.length = Math.min(recent.length, RECENT_MAX);
    for (const listener of listeners) listener();
  }
}

/** Dev and e2e builds: the latest events, newest first (the Lab's Platform view lists them). */
export function recentAnalyticsEvents(): readonly TrackedEvent[] {
  return __DEV_SURFACES__ ? [...recent] : [];
}

export function subscribeAnalyticsEvents(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Withdrawn consent: the sink forgets the user (a vendor clears its ids). */
export function resetAnalyticsSink(): void {
  sink?.reset?.();
}
