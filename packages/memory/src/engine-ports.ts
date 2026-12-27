/**
 * Ports the ENGINE adds beside the contract's host ports (ports.ts): the model that extracts and consolidates, where
 * profiles live, and the listing the screens read. Each store implements `MemoryAdminPort` and `ProfileStorePort`
 * next to `MemoryStoragePort`; hosts that have no screens need neither.
 */
import type { VisibilityFilter } from './ports.ts';
import type { Anchor, AnchorKind, Memory, MemoryKind, MemoryStatus } from './types.ts';

/**
 * A small-model call: one prompt in, text out (the extractor / summariser role). A scripted implementation drives
 * the tests; the host wires a real one through model routing. Rejecting means "the model is down": the engine skips
 * the step (extraction retries as a job; consolidation falls back to its deterministic rules).
 */
export interface ExtractorModel {
  complete(request: { readonly system: string; readonly prompt: string }, signal?: AbortSignal): Promise<string>;
}

export interface Profile {
  readonly anchor: Anchor;
  readonly text: string;
  /** Digest of the memories the text was written from: unchanged input never rewrites the profile. */
  readonly inputDigest: string;
  readonly version: number;
}

/** Where the working-style profile, project summary and business brief (the fixed block's parts) are kept. */
export interface ProfileStorePort {
  getProfile(anchor: Anchor): Promise<Profile | null>;
  putProfile(profile: Profile): Promise<void>;
}

export interface MemoryListFilter {
  readonly anchor?: Anchor;
  /** Every anchor of one kind (the app's memories filtered by where they apply); `anchor` wins when both are set. */
  readonly anchorKind?: AnchorKind;
  readonly kind?: MemoryKind;
  readonly status?: MemoryStatus;
  readonly categoryId?: string | null;
  /** Substring over the text, case-insensitive. */
  readonly text?: string;
  /** Only pinned (true) or only unpinned (false) notes; absent: both. */
  readonly pinned?: boolean;
  readonly limit: number;
  /** Opaque: the previous page's `next`. */
  readonly after?: string;
}

export interface MemoryPage {
  readonly memories: readonly Memory[];
  readonly next: string | null;
}

/** What the three screens read: a filtered listing and per-status counts, both inside the visibility filter. */
export interface MemoryAdminPort {
  list(filter: MemoryListFilter, visibility: VisibilityFilter): Promise<MemoryPage>;
  /** Counts over what the filter lets the caller see (a hidden memory is not counted). */
  count(filter: Omit<MemoryListFilter, 'limit' | 'after'>, visibility: VisibilityFilter): Promise<number>;
}
