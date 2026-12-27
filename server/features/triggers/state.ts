/**
 * The triggers module's per-server wiring: how outgoing webhooks are sent and retried, how monitors probe, how a
 * branch ready for review is made, and how often the tick runs. The defaults are the deployment's; tests and the
 * verifier swap pieces in with `configureTriggers` before the server is ready.
 */
import type { AutomationOutput } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { UrlRules } from '../../core/net/safe-fetch.ts';
import type { AppServices } from '../../core/module.ts';
import { safeSender, type WebhookSender } from '../../core/webhooks/sender.ts';
import { defaultProbes, type MonitorProbes } from './probes.ts';
import type { stepMonitor } from './monitors.ts';
import type { FiringRow, TriggerRow, TriggersDb } from './repo.ts';
import { lanesReviewBranches, type ReviewBranchPort } from './review-branch.ts';
import type { signOutgoing, verifyIncoming } from './signing.ts';
import type { slotKey, slotToFire } from './slots.ts';

/**
 * Shadow mode's gate over the executor (A5.11, registered by ../shadow/module.ts; absent: every trigger acts). A
 * trigger in shadow decides but makes nothing: its session runs in plan mode, and its outputs are recorded as what it
 * would have made instead of being made.
 */
export interface AutomationGate {
  /** Records where a new trigger starts (in its creation's transaction). */
  created(trx: TriggersDb, trigger: TriggerRow, startIn: 'shadow' | 'live', by: Principal): Promise<void>;
  /** Whether `trigger` acts (live) now. */
  acts(trigger: TriggerRow): Promise<boolean>;
  /** The firing's outputs through the gate: live, `make` makes them; in shadow, they are recorded and `make` is not called. */
  outputs(
    trigger: TriggerRow,
    firing: FiringRow,
    outputs: readonly AutomationOutput[],
    make: () => Promise<void>,
  ): Promise<void>;
}

export interface TriggersConfig {
  readonly sender: WebhookSender;
  /** Wait after failed attempt n (index n - 1) before the next; after the last, the delivery is `failed`. */
  readonly retryDelaysMs: readonly number[];
  readonly probes: MonitorProbes;
  readonly reviewBranches: ReviewBranchPort;
  /** What a webhook output's URL may be (the deployment: https, public addresses only). */
  readonly urlRules: UrlRules;
  readonly tickMs: number;
  readonly gate?: AutomationGate;
  /** Test seams: the verifier swaps in broken decisions to prove its checks fail. Never set by the app. */
  readonly decide?: TriggerDecisions;
}

/** The decisions the verifier may swap (./state.ts `decide`). */
export interface TriggerDecisions {
  readonly verify?: typeof verifyIncoming;
  readonly step?: typeof stepMonitor;
  readonly slot?: typeof slotToFire;
  readonly slotKey?: typeof slotKey;
  readonly webhookKey?: (id: string, timestamp: string) => string;
  readonly sign?: typeof signOutgoing;
  /** The executor ignores the gate (shadow mode's wiring mutant). */
  readonly ungated?: boolean;
}

const states = new WeakMap<AppServices, TriggersConfig>();

export const RETRY_DELAYS_MS: readonly number[] = [5_000, 30_000, 120_000, 600_000, 3_600_000];

export function triggersOf(services: AppServices): TriggersConfig {
  let state = states.get(services);
  if (state === undefined) {
    state = {
      sender: safeSender,
      retryDelaysMs: RETRY_DELAYS_MS,
      probes: defaultProbes(services),
      reviewBranches: lanesReviewBranches(services),
      urlRules: {},
      tickMs: 15_000,
    };
    states.set(services, state);
  }
  return state;
}

export function configureTriggers(services: AppServices, change: Partial<TriggersConfig>): void {
  states.set(services, { ...triggersOf(services), ...change });
}
