/**
 * The dependency watch's per-server wiring (A5.12): the two feeds (the real ones go out only through the egress
 * allowlist to the advisory host and the registry) and the verifier's seams. Tests give local fake feeds with
 * `configureDependencyWatch` (the real advisory host is never called in a test).
 */
import type { AppServices } from '../../core/module.ts';
import {
  allowlistedFetch,
  npmReleaseFeed,
  NPM_REGISTRY_HOST,
  osvFeed,
  OSV_HOST,
  type AdvisoryFeed,
  type FetchLike,
  type ReleaseFeed,
} from './feeds.ts';
import type { WatchDeps } from './watch.ts';

export interface DependencyWatchConfig {
  readonly advisories: AdvisoryFeed;
  readonly releases: ReleaseFeed;
  /** Test seams: the verifier swaps in a broken gate. Never set by the app. */
  readonly decide?: WatchDeps['decide'];
}

const states = new WeakMap<AppServices, DependencyWatchConfig>();

const outside: FetchLike = (url, init) => fetch(url, init);

export function dependencyWatchOf(services: AppServices): DependencyWatchConfig {
  let state = states.get(services);
  if (state === undefined) {
    state = {
      advisories: osvFeed(allowlistedFetch([OSV_HOST], outside)),
      releases: npmReleaseFeed(allowlistedFetch([NPM_REGISTRY_HOST], outside)),
    };
    states.set(services, state);
  }
  return state;
}

export function configureDependencyWatch(services: AppServices, change: Partial<DependencyWatchConfig>): void {
  states.set(services, { ...dependencyWatchOf(services), ...change });
}
