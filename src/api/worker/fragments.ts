/**
 * Fragment tables: how a backend finds the code that serves an endpoint. Every feature API (src/api/contract,
 * FEATURE_APIS) has one fragment per backend — its mock (./mock/fragments.ts) and its HTTP routes
 * (./http/routes.ts) — listed in that backend's table as one of:
 *  - `core(api, fragment)`: bundled with api.worker's start-up code. Only what the shell and the default tab call
 *    while the first screen loads (the boot path), so a chat-first start evaluates nothing else;
 *  - `lazy(api, () => import(…))`: loaded the first time one of its endpoints is called. The web build fetches its
 *    chunk then (vite.config.ts › worker); the desktop build, whose workers are single files, has it inlined and
 *    evaluates it then.
 * Which endpoints a fragment serves comes from its contract API (its `endpoints` table), so a table can never route
 * an endpoint to the wrong feature. tests/unit/api/fragments.test.ts checks every endpoint has exactly one fragment
 * per backend and that both tables agree on the boot path.
 */
import type { EndpointId, FeatureApi } from '../contract/index.ts';

interface CoreEntry<F> {
  readonly kind: 'core';
  readonly api: FeatureApi;
  readonly fragment: F;
}

interface LazyEntry<F> {
  readonly kind: 'lazy';
  readonly api: FeatureApi;
  readonly load: () => Promise<F>;
  /** Realtime action types the fragment answers (the mock: a board's `viewing`): one loads it, if it is not yet. */
  readonly wakesOn?: readonly string[];
}

export type FragmentEntry<F> = CoreEntry<F> | LazyEntry<F>;

/** A fragment on the boot path: bundled with the worker's start-up code. */
export function core<F>(api: FeatureApi, fragment: F): FragmentEntry<F> {
  return { kind: 'core', api, fragment };
}

/** A fragment loaded the first time one of its endpoints is called. */
export function lazy<F>(
  api: FeatureApi,
  load: () => Promise<F>,
  options: { readonly wakesOn?: readonly string[] } = {},
): FragmentEntry<F> {
  return { kind: 'lazy', api, load, ...options };
}

/** Developer-facing messages of programming errors (never served). */
const DIAGNOSTIC = {
  duplicate: 'fragments: two fragments serve ',
  missing: 'fragments: no fragment serves ',
} as const;

/** The endpoint ids a feature API declares (request and stream endpoints). */
export function endpointIdsOf(api: FeatureApi): EndpointId[] {
  return Object.keys(api.endpoints) as EndpointId[];
}

/**
 * A backend's fragment table: the entry serving each endpoint, and each lazy entry's module loaded once (a failed
 * load is forgotten, so the next call tries again: a chunk that failed to download while offline loads later).
 */
export class FragmentTable<F> {
  readonly entries: readonly FragmentEntry<F>[];
  readonly #byEndpoint = new Map<string, FragmentEntry<F>>();
  readonly #loads = new Map<FragmentEntry<F>, Promise<F>>();

  constructor(entries: readonly FragmentEntry<F>[]) {
    this.entries = entries;
    for (const entry of entries) {
      for (const id of endpointIdsOf(entry.api)) {
        if (this.#byEndpoint.has(id)) throw new Error(DIAGNOSTIC.duplicate + id);
        this.#byEndpoint.set(id, entry);
      }
    }
  }

  /** The entry serving `endpoint` (a developer error when there is none: the table is incomplete). */
  entryOf(endpoint: EndpointId): FragmentEntry<F> {
    const entry = this.#byEndpoint.get(endpoint);
    if (entry === undefined) throw new Error(DIAGNOSTIC.missing + endpoint);
    return entry;
  }

  /** The entry's fragment: at once for a core one, once its module loaded for a lazy one. */
  load(entry: FragmentEntry<F>): Promise<F> {
    if (entry.kind === 'core') return Promise.resolve(entry.fragment);
    const known = this.#loads.get(entry);
    if (known !== undefined) return known;
    const loading = entry.load().catch((error: unknown) => {
      this.#loads.delete(entry);
      throw error;
    });
    this.#loads.set(entry, loading);
    return loading;
  }

  /** Every fragment, lazy ones loaded (tests, the OpenAPI generator). */
  async loadAll(): Promise<{ readonly entry: FragmentEntry<F>; readonly fragment: F }[]> {
    return Promise.all(this.entries.map(async (entry) => ({ entry, fragment: await this.load(entry) })));
  }
}
