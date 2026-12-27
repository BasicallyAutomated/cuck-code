/**
 * The rule the start route calls, looked up per server so a proof can run the same HTTP route over a MUTANT copy of
 * ./service.ts (tests/node/work-together/support.ts `loadMutant`) and show its check catches it. Nothing but a test
 * sets it.
 */
import type { AppServices } from '../../core/module.ts';
import { createFromStarter } from './service.ts';

export interface StartersCore {
  readonly createFromStarter: typeof createFromStarter;
}

const cores = new WeakMap<AppServices, Partial<StartersCore>>();

/** Tests: run the routes over these rules instead; null puts the real ones back. */
export function setStartersCore(services: AppServices, core: Partial<StartersCore> | null): void {
  if (core === null) cores.delete(services);
  else cores.set(services, core);
}

export const startersCore = (services: AppServices): StartersCore => ({ createFromStarter, ...cores.get(services) });
