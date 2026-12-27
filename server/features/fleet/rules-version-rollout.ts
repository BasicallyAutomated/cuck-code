/**
 * Which rules version NEW jobs are admitted under, and how it changes (ledger A3.30; ./rules-version.ts). A rollout
 * moves new jobs to a version; a rollback, one command (./rules-version-cli.ts), puts the version before it back. A job
 * already admitted keeps the version it was stamped with either way: a rollout never changes who goes next among jobs
 * already waiting, so a client that read the queue a moment ago still agrees with it.
 *
 * The state is plain data behind a small store (a JSON file on the server, memory in tests): every change is appended
 * to its history with who made it and when.
 */
import type { PlacementJob } from './scheduler.ts';
import {
  clientsBehind,
  isKnownVersion,
  LATEST_RULES_VERSION,
  rulesFor,
  stampJob,
  type FleetRules,
  type RulesAdmitter,
  type RulesClient,
  type StampedJob,
} from './rules-version.ts';

export interface RolloutChange {
  readonly at: string;
  readonly by: string;
  readonly from: number;
  readonly to: number;
  readonly kind: 'rollout' | 'rollback';
}

export interface RolloutState {
  /** New jobs are admitted under this version. */
  readonly active: number;
  /** What a rollback goes back to (null: nothing to roll back to). */
  readonly previous: number | null;
  readonly history: readonly RolloutChange[];
}

export interface RolloutStore {
  load(): Promise<RolloutState | null>;
  save(state: RolloutState): Promise<void>;
  /**
   * The stored state if it changed since the last read, synchronously (a file another process wrote: the CLI's
   * rollback reaches a running server at its next admission); undefined when nothing changed or the store cannot tell.
   */
  peek?(): RolloutState | null | undefined;
}

export const memoryRolloutStore = (
  initial: RolloutState | null = null,
): RolloutStore & { state(): RolloutState | null } => {
  let saved = initial;
  return {
    load: () => Promise.resolve(saved),
    save: (state) => {
      saved = state;
      return Promise.resolve();
    },
    state: () => saved,
  };
};

export const initialRollout = (version = LATEST_RULES_VERSION): RolloutState => ({
  active: version,
  previous: null,
  history: [],
});

export class RolloutRefused extends Error {}

export interface RolloutOptions {
  readonly store: RolloutStore;
  readonly now: () => Date;
  /** The clients connected now (dispatch clients and workers); a rollout waits for the ones behind. */
  readonly clients?: () => readonly RulesClient[];
}

export class RulesRollout implements RulesAdmitter {
  readonly #store: RolloutStore;
  readonly #now: () => Date;
  readonly #clients: () => readonly RulesClient[];
  #state: RolloutState = initialRollout();

  constructor(options: RolloutOptions) {
    this.#store = options.store;
    this.#now = options.now;
    this.#clients = options.clients ?? (() => []);
  }

  /** Reads the stored state (none stored: the newest version, nothing to roll back to). */
  async load(): Promise<void> {
    const stored = await this.#store.load();
    this.#state = stored !== null && isKnownVersion(stored.active) ? stored : initialRollout();
  }

  state(): RolloutState {
    return this.#state;
  }

  active(): FleetRules {
    return rulesFor(this.#state.active);
  }

  /** Rule 1: the job is placed by the version active now, for as long as it waits. */
  admit<J extends PlacementJob>(job: J): StampedJob<J> {
    const changed = this.#store.peek?.();
    if (changed !== undefined && changed !== null && isKnownVersion(changed.active)) this.#state = changed;
    return stampJob(job, this.active());
  }

  /**
   * New jobs move to `version`. Refused for an unknown version, and when no connected placing client knows it (nobody
   * could place a new job). Clients behind it keep placing the jobs of the versions they know; the jobs of the new
   * version go to the clients that know it (rule 2), so the two never decide about the same job.
   */
  async rollOut(version: number, by: string, options: { readonly force?: boolean } = {}): Promise<RolloutState> {
    if (!isKnownVersion(version)) throw new RolloutRefused(`No fleet rules version ${String(version)}.`);
    if (version === this.#state.active) throw new RolloutRefused(`Version ${String(version)} is already active.`);
    const placing = this.#clients().filter((client) => client.places);
    const behind = clientsBehind(placing, version);
    if (placing.length > 0 && behind.length === placing.length && options.force !== true)
      throw new RolloutRefused(
        `No placing client knows version ${String(version)}: ${behind
          .map((client) => `${client.id} (knows ${String(client.knows)})`)
          .join(', ')}.`,
      );
    return this.write({ active: version, previous: this.#state.active }, 'rollout', by);
  }

  /** The placing clients that do not know the active version (they place only older jobs). */
  behind(): readonly RulesClient[] {
    return clientsBehind(this.#clients(), this.#state.active);
  }

  /** The one-command rollback: new jobs go back to the version before the last rollout. */
  async rollBack(by: string): Promise<RolloutState> {
    const previous = this.#state.previous;
    if (previous === null) throw new RolloutRefused('Nothing to roll back to.');
    return this.write({ active: previous, previous: this.#state.active }, 'rollback', by);
  }

  private async write(
    next: { readonly active: number; readonly previous: number },
    kind: RolloutChange['kind'],
    by: string,
  ): Promise<RolloutState> {
    const change: RolloutChange = {
      at: this.#now().toISOString(),
      by,
      from: this.#state.active,
      to: next.active,
      kind,
    };
    const state: RolloutState = { ...next, history: [...this.#state.history, change] };
    await this.#store.save(state);
    this.#state = state;
    return state;
  }
}
