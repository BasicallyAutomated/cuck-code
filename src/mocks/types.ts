/**
 * Mock-variant shapes. Every fetchable shape in the contract has a typed variant set exported from
 * its route's stub-data file (src/mocks/<route>.mock.ts). These are the first draft of the backend
 * API contract: the UI renders exclusively from them (through the ApiClient → api.worker → MockBackend).
 */
import type { ApiError, StreamEvent } from '../api/contract/index.ts';

/** GET shapes. `loading` describes the never-resolving pending state used to render loading UI. */
export interface MockVariants<T> {
  readonly populated: T;
  readonly empty: T;
  readonly error: ApiError;
  readonly loading: { readonly delayMs: number };
}

/** Streaming endpoints (send, regenerate). Event scripts exclude timing; the MockBackend paces them. */
export interface MockStreamVariants {
  readonly populated: readonly StreamEvent[];
  /** created → completed with no deltas. */
  readonly empty: readonly StreamEvent[];
  /** The POST itself fails before any event. */
  readonly errorBeforeStart: ApiError;
  /** Some deltas, then `message.error`. */
  readonly errorMidStream: readonly StreamEvent[];
  /** Time to first token for the slow/loading variant. */
  readonly loading: { readonly firstTokenDelayMs: number };
}

/** POST/PATCH/cancel shapes. */
export interface MockMutationVariants<Res> {
  readonly success: Res;
  readonly error: ApiError;
}
