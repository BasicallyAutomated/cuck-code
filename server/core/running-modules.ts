/**
 * Which modules this app runs (set once by `buildApp`). Local mode runs a subset (LOCAL_MODULES, L.4–L.9 of the
 * local-only re-plan), so a module that reaches into another one's tables asks first: a piece whose module is not
 * here is left out instead of failing on a missing table. The old hosted build runs every module and answers true for all of
 * them. An app built some other way (a tool that never called `buildApp`) answers true too: nothing is withheld.
 */
import type { AppServices } from './module.ts';

const running = new WeakMap<AppServices, ReadonlySet<string>>();

/** `buildApp`: these are the app's modules. */
export function setRunningModules(services: AppServices, ids: readonly string[]): void {
  running.set(services, new Set(ids));
}

/** Whether module `id` runs in this app. */
export function moduleRuns(services: AppServices, id: string): boolean {
  return running.get(services)?.has(id) ?? true;
}

/** Whether every one of `ids` runs in this app. */
export const modulesRun = (services: AppServices, ids: readonly string[]): boolean =>
  ids.every((id) => moduleRuns(services, id));
