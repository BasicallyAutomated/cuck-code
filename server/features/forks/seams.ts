/**
 * The rules the fork and replay routes call, looked up per server so a proof can run the same HTTP routes over a
 * MUTANT copy of ./replay.ts or ./fork.ts (tests/node/work-together/support.ts `loadMutant`) and show its check
 * catches it. Nothing but a test sets them.
 */
import type { AppServices } from '../../core/module.ts';
import { forkSession } from './fork.ts';
import { runReplay } from './replay.ts';

export interface ForksCore {
  readonly forkSession: typeof forkSession;
  readonly runReplay: typeof runReplay;
}

const cores = new WeakMap<AppServices, Partial<ForksCore>>();

/** Tests: run the routes over these rules instead; null puts the real ones back. */
export function setForksCore(services: AppServices, core: Partial<ForksCore> | null): void {
  if (core === null) cores.delete(services);
  else cores.set(services, core);
}

export const forksCore = (services: AppServices): ForksCore => ({ forkSession, runReplay, ...cores.get(services) });
