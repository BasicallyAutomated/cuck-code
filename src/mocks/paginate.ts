/**
 * Cursor pagination for the mock backend (the reference semantics of the contract's CursorPage).
 *
 * Order: every collection has one canonical ascending order (oldest → newest by its sort key), and
 * `data` is always in that order — for every page, in both directions. So `prevCursor` (older) is the
 * gap before `data[0]` and `nextCursor` (newer) the gap after `data.at(-1)`, matching the contract's
 * names. A query without a cursor returns the NEWEST `limit` items. (A UI that lists newest-first,
 * such as the sidebar, reverses for display.)
 *
 * Cursors are opaque gaps between two adjacent items, expressed through a neighbour's sort key (keyset
 * pagination) — never an offset. So a page fetched later still continues exactly where its neighbour
 * ended even after items were appended, moved (a conversation's `updatedAt` changed) or replaced in
 * place (regenerate keeps a message's position); and either cursor can be used in either direction,
 * which is what makes refetching a window of pages reproduce that window.
 *
 * `limit` above MAX_PAGE_LIMIT is clamped (server-enforced bound); a limit below 1, a malformed cursor,
 * or `before` and `after` together are rejected.
 *
 * Environment-neutral (worker, jsdom, Node).
 */
import { MAX_PAGE_LIMIT, type Cursor, type CursorPage, type PageQuery } from '../api/contract/index.ts';

/** Sort key compared element by element (numbers numerically, strings by code unit). */
export type SortKey = readonly (string | number)[];

/** Random-access view of an ascending collection; lets a 10,000-message thread page without materializing. */
export interface Sequence<T> {
  readonly length: number;
  at(index: number): T;
  keyAt(index: number): SortKey;
}

export type PageQueryProblem = 'limit' | 'cursor' | 'conflicting-cursors';

export type PageResult<T> =
  { readonly ok: true; readonly page: CursorPage<T> } | { readonly ok: false; readonly problem: PageQueryProblem };

/** Gap between two adjacent items: just before, or just after, the item with `key`. */
interface Gap {
  readonly side: 'before' | 'after';
  readonly key: SortKey;
}

const CURSOR_VERSION = 1;
const SIDE_CODE = { before: 0, after: 1 } as const;

export function compareKeys(a: SortKey, b: SortKey): number {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x < y ? -1 : 1;
    if (typeof x === 'string' && typeof y === 'string') return x < y ? -1 : 1;
    // Mixed types never occur for a well-formed collection; order them deterministically anyway.
    return typeof x === 'number' ? -1 : 1;
  }
  return a.length - b.length;
}

/** First index whose key is ≥ `key` (or > `key` when `strict`). Binary search: O(log n) keyAt calls. */
function bound<T>(sequence: Sequence<T>, key: SortKey, strict: boolean): number {
  let low = 0;
  let high = sequence.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const order = compareKeys(sequence.keyAt(mid), key);
    if (order < 0 || (strict && order === 0)) low = mid + 1;
    else high = mid;
  }
  return low;
}

function base64UrlEncode(text: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(text: string): string | undefined {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return undefined;
  try {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

export function encodeCursor(gap: Gap): Cursor {
  return base64UrlEncode(JSON.stringify([CURSOR_VERSION, SIDE_CODE[gap.side], ...gap.key]));
}

export function decodeCursor(cursor: Cursor): Gap | undefined {
  const json = base64UrlDecode(cursor);
  if (json === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed) || parsed.length < 3 || parsed[0] !== CURSOR_VERSION) return undefined;
  const [, side, ...key] = parsed as unknown[];
  if (side !== SIDE_CODE.before && side !== SIDE_CODE.after) return undefined;
  if (!key.every((part) => typeof part === 'string' || (typeof part === 'number' && Number.isFinite(part)))) {
    return undefined;
  }
  return { side: side === SIDE_CODE.before ? 'before' : 'after', key: key as SortKey };
}

/** Index (0…length) of the gap a cursor names, in the collection as it is now. */
function gapIndex<T>(sequence: Sequence<T>, gap: Gap): number {
  return bound(sequence, gap.key, gap.side === 'after');
}

/** Cursor for the gap at `index` (before item `index`), named through whichever neighbour exists. */
function cursorAt<T>(sequence: Sequence<T>, index: number): Cursor {
  return index < sequence.length
    ? encodeCursor({ side: 'before', key: sequence.keyAt(index) })
    : encodeCursor({ side: 'after', key: sequence.keyAt(index - 1) });
}

/** The [start, end) window a query selects, or the reason it is invalid. */
export function pageWindow<T>(
  sequence: Sequence<T>,
  query: PageQuery,
): { readonly start: number; readonly end: number } | PageQueryProblem {
  if (!Number.isInteger(query.limit) || query.limit < 1) return 'limit';
  if (query.before !== undefined && query.after !== undefined) return 'conflicting-cursors';
  const limit = Math.min(query.limit, MAX_PAGE_LIMIT);
  const cursor = query.before ?? query.after;
  if (cursor === undefined) return { start: Math.max(0, sequence.length - limit), end: sequence.length };
  const gap = decodeCursor(cursor);
  if (!gap) return 'cursor';
  const at = gapIndex(sequence, gap);
  return query.before !== undefined
    ? { start: Math.max(0, at - limit), end: at }
    : { start: at, end: Math.min(sequence.length, at + limit) };
}

export function paginate<T>(sequence: Sequence<T>, query: PageQuery): PageResult<T> {
  const window = pageWindow(sequence, query);
  if (typeof window === 'string') return { ok: false, problem: window };
  const { start, end } = window;
  const data: T[] = [];
  for (let index = start; index < end; index++) data.push(sequence.at(index));
  return {
    ok: true,
    page: {
      data,
      prevCursor: start > 0 ? cursorAt(sequence, start) : null,
      nextCursor: end < sequence.length ? cursorAt(sequence, end) : null,
    },
  };
}

/** Sequence over an array that is already in ascending key order. */
export function arraySequence<T>(items: readonly T[], keyOf: (item: T) => SortKey): Sequence<T> {
  return {
    length: items.length,
    at: (index) => items[index] as T,
    keyAt: (index) => keyOf(items[index] as T),
  };
}

/** Canonical order of timestamped collections: ascending (updatedAt, id). */
export function compareByUpdated(
  a: { readonly updatedAt: string; readonly id: string },
  b: { readonly updatedAt: string; readonly id: string },
): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Sort key matching compareByUpdated. */
export const updatedKey = (item: { readonly updatedAt: string; readonly id: string }): SortKey => [
  item.updatedAt,
  item.id,
];

/** A whole collection as one page (the shape of a `populated`/`empty` list variant). */
export function wholePage<T>(items: readonly T[]): CursorPage<T> {
  return { data: items, prevCursor: null, nextCursor: null };
}

/**
 * A sort key whose ascending order is the REVERSE of `parts`' natural order, for collections listed top-down in
 * a natural order (names A → Z) whose contract order is that listing reversed (no cursor = the top of the list;
 * a client reverses each page, as for conversations). A string becomes its code units negated, closed by a
 * terminator (so "ab", a prefix of "abc", sorts after it); a number is negated. Numbers only, so the key
 * survives the cursor's JSON round-trip whatever the text holds.
 */
export function descendingKey(parts: readonly (string | number)[]): SortKey {
  const key: number[] = [];
  for (const part of parts) {
    if (typeof part === 'number') {
      key.push(-part);
      continue;
    }
    for (let index = 0; index < part.length; index++) key.push(-part.charCodeAt(index));
    key.push(1);
  }
  return key;
}
