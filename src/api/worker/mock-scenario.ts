/**
 * Applies the dev/e2e scenario grammar (src/mocks/scenario.ts) to individual requests.
 *
 *  - An endpoint override beats the global state; `@pageN` limits it to the Nth request of that endpoint
 *    (for listMessages: the Nth page fetched for the same conversation), every other request falling
 *    back to the global state.
 *  - `errorOnce` fails the first request that resolves to it and serves normally afterwards (so Retry
 *    recovers).
 *  - `empty` that applies to every request of a collection seeds that collection empty at start-up, so
 *    the endpoint answers with its `empty` variant and mutations (a first conversation, a first message)
 *    still show up afterwards. An `empty` limited to one page answers that one request with the variant.
 */
import type { EndpointId } from '../contract/index.ts';
import type { EndpointVariant, MockScenario } from '../../mocks/scenario.ts';

/** What one query (GET) does. */
export type QueryBehavior = 'serve' | 'empty' | 'fail' | 'pend' | 'slow';
/** What one mutation (POST/PATCH/cancel) does. */
export type MutationBehavior = 'succeed' | 'fail' | 'pend' | 'slow';
/** Which stream script runs, and how it is paced. */
export type StreamPlan = 'populated' | 'empty' | 'errorBeforeStart' | 'errorMidStream' | 'loading' | 'slow';

export class ScenarioState {
  readonly #scenario: MockScenario;
  readonly #requests = new Map<EndpointId, Map<string, number>>();
  readonly #failedOnce = new Set<EndpointId>();

  constructor(scenario: MockScenario) {
    this.#scenario = scenario;
  }

  /** True when `empty` applies to every request of the endpoint (its collection starts empty). */
  seedsEmpty(endpoint: EndpointId): boolean {
    const override = this.#scenario.endpoints[endpoint];
    const variant = override && override.page === undefined ? override.variant : this.#scenario.global;
    return variant === 'empty';
  }

  /**
   * Whether the scenario names this endpoint itself (`?mock=getOnboarding:empty`), not only through the global state:
   * for an endpoint whose empty variant changes the whole app (first-run onboarding), which a page's empty state
   * must never do.
   */
  overridden(endpoint: EndpointId): boolean {
    return this.#scenario.endpoints[endpoint] !== undefined;
  }

  /** Whether the scenario names this endpoint with this variant (`?mock=getSession:member`: who the mock acts as). */
  names(endpoint: EndpointId, variant: EndpointVariant): boolean {
    return this.#scenario.endpoints[endpoint]?.variant === variant;
  }

  /** The variant in effect for the next request; `scope` separates page counters (e.g. per thread). */
  next(endpoint: EndpointId, scope = ''): EndpointVariant {
    let counters = this.#requests.get(endpoint);
    if (!counters) {
      counters = new Map();
      this.#requests.set(endpoint, counters);
    }
    const ordinal = (counters.get(scope) ?? 0) + 1;
    counters.set(scope, ordinal);

    const override = this.#scenario.endpoints[endpoint];
    const variant: EndpointVariant =
      override && (override.page === undefined || override.page === ordinal)
        ? override.variant
        : (this.#scenario.global ?? 'populated');
    if (variant !== 'errorOnce') return variant;
    if (this.#failedOnce.has(endpoint)) return 'populated';
    this.#failedOnce.add(endpoint);
    return 'error';
  }
}

export function queryBehavior(variant: EndpointVariant): QueryBehavior {
  switch (variant) {
    case 'populated':
    case 'success':
    case 'member':
      return 'serve';
    case 'empty':
      return 'empty';
    case 'loading':
      return 'pend';
    case 'slow':
      return 'slow';
    case 'error':
    case 'errorOnce':
    case 'errorBeforeStart':
    case 'errorMidStream':
      return 'fail';
  }
}

export function mutationBehavior(variant: EndpointVariant): MutationBehavior {
  switch (variant) {
    case 'populated':
    case 'success':
    case 'member':
    case 'empty':
      return 'succeed';
    case 'loading':
      return 'pend';
    case 'slow':
      return 'slow';
    case 'error':
    case 'errorOnce':
    case 'errorBeforeStart':
    case 'errorMidStream':
      return 'fail';
  }
}

export function streamPlan(variant: EndpointVariant): StreamPlan {
  switch (variant) {
    case 'populated':
    case 'success':
    case 'member':
      return 'populated';
    case 'empty':
      return 'empty';
    case 'loading':
      return 'loading';
    case 'slow':
      return 'slow';
    case 'errorMidStream':
      return 'errorMidStream';
    case 'error':
    case 'errorOnce':
    case 'errorBeforeStart':
      return 'errorBeforeStart';
  }
}
