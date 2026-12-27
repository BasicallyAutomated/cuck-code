/**
 * One instance of a link's live parts per app and per link (accounts phase 4b): its runner, its event relay, its game
 * servers, its page tunnels. Each is made on first use for a link and dropped when that link is unlinked, so nothing
 * one hub's stream holds (its way up, its subscriptions, its tunnels) is ever another hub's.
 */
import type { AppServices } from '../../core/module.ts';

export interface PerLink<T> {
  /** The link's instance (made now when it has none). */
  of(services: AppServices, linkId: string): T;
  /** The link's instance, if it has one. */
  peek(services: AppServices, linkId: string): T | undefined;
  /** Every link's instance, in the order they were made. */
  all(services: AppServices): readonly T[];
  /** Forgets the link's instance (its link was unlinked) and answers it. */
  drop(services: AppServices, linkId: string): T | undefined;
}

export function perLink<T>(make: (services: AppServices, linkId: string) => T): PerLink<T> {
  const apps = new WeakMap<AppServices, Map<string, T>>();
  const mapOf = (services: AppServices): Map<string, T> => {
    let map = apps.get(services);
    if (map === undefined) {
      map = new Map();
      apps.set(services, map);
    }
    return map;
  };
  return {
    of(services, linkId) {
      const map = mapOf(services);
      let instance = map.get(linkId);
      if (instance === undefined) {
        instance = make(services, linkId);
        map.set(linkId, instance);
      }
      return instance;
    },
    peek: (services, linkId) => apps.get(services)?.get(linkId),
    all: (services) => [...(apps.get(services)?.values() ?? [])],
    drop(services, linkId) {
      const map = apps.get(services);
      const instance = map?.get(linkId);
      map?.delete(linkId);
      return instance;
    },
  };
}
