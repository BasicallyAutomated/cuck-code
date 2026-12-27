/** Shared REST/JSON primitives. Timestamps are ISO-8601 UTC strings; ids are opaque strings. */

/** Opaque, but never empty, '.' or '..': ids are URL path segments, where those would address another endpoint. */
export type Id = string;
export type IsoTimestamp = string;
export type Cursor = string;

/**
 * Cursor pagination, both directions. `prevCursor` fetches OLDER items, `nextCursor` NEWER items.
 * Both are always present (null at the ends) so clients can refetch any window without collapsing it.
 */
export interface CursorPage<T> {
  readonly data: readonly T[];
  readonly prevCursor: Cursor | null;
  readonly nextCursor: Cursor | null;
}

/** Query for a page. Exactly one of `before`/`after` may be set; neither = the newest page. */
export interface PageQuery {
  readonly limit: number;
  readonly before?: Cursor;
  readonly after?: Cursor;
}

/** Server-enforced upper bound for `limit` (documented in docs/api-contract.md). */
export const MAX_PAGE_LIMIT = 100;

/**
 * An HTTP header as it was sent or received (signature headers included; their values are not secrets). The webhook
 * sender records them (server/core/webhooks/sender.ts); was the Developers contract's until L.11.
 */
export interface HttpHeader {
  readonly name: string;
  readonly value: string;
}
