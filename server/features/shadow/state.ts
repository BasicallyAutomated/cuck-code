/** Shadow mode's per-server seams (A5.11): the verifier swaps in broken rules to prove its checks fail. */
import type { AppServices } from '../../core/module.ts';
import type { ShadowDeps } from './shadow.ts';

export interface ShadowConfig {
  /** Test seams. Never set by the app. */
  readonly decide?: ShadowDeps['decide'];
}

const states = new WeakMap<AppServices, ShadowConfig>();

export const shadowOf = (services: AppServices): ShadowConfig => states.get(services) ?? {};

export function configureShadow(services: AppServices, change: ShadowConfig): void {
  states.set(services, { ...shadowOf(services), ...change });
}
