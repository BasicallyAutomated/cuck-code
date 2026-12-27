/**
 * Cursor (keyset) pagination as the contract has it (docs/api-contract.md › Pagination; the mock's reference
 * semantics: src/mocks/paginate.ts), for any collection. Routes parse the query with the contract's `pageQueryShape`
 * (src/api/worker/schemas.ts) plus their filters; this file checks the limit and the cursors:
 *
 *  - a collection has ONE ascending order, a tuple of sort keys ending in a unique one (the id);
 *  - no cursor answers the newest `limit` items; `before` the `limit` items just older than the cursor, `after` the
 *    `limit` items just newer; each page's `data` is ascending either way;
 *  - a cursor is an opaque gap expressed through a neighbour's sort key (never an offset), so a page fetched later
 *    continues exactly where its neighbour ended even after items moved;
 *  - `limit` above MAX_PAGE_LIMIT is clamped; `limit < 1`, a malformed cursor, or both cursors answer `validation`.
 *
 *   const page = await keysetPage(query, [
 *     { ref: 'c.updated_at', kind: 'timestamp' },
 *     { ref: 'c.id', kind: 'uuid' },
 *   ], (slice) => db.selectFrom('chat_conversations as c')…where(slice.where).orderBy(slice.order).limit(slice.limit).execute(),
 *     (row) => [row.updated_at, row.id], toView);
 *
 * Timestamps in a key must be written by the server at millisecond precision (`services.now()`, never `now()`):
 * a cursor carries a JavaScript Date, and a microsecond the cursor lost would break the equality it relies on.
 *
 * The cursor's values are compared as they are (timestamps are ISO text in SQLite, which orders like the instants they
 * name).
 *
 * Keys may run in either direction (`desc: true`: a files listing's "folders first, then name"); mixed directions
 * compare with the expanded OR form.
 */
import { sql, type RawBuilder, type SqlBool } from 'kysely';
import { MAX_PAGE_LIMIT, type CursorPage, type PageQuery } from '../../../src/api/contract/index.ts';
import { validation } from '../errors.ts';

export type KeyKind = 'text' | 'timestamp' | 'int' | 'uuid';

/** One sort key: the column (or expression) and how its values are written in a cursor. */
export interface SortKey {
  /** A column reference (`c.updated_at`) or an SQL expression (`sql\`lower(f.name)\``). */
  readonly ref: string | RawBuilder<unknown>;
  readonly kind: KeyKind;
  /** This key runs descending in the collection's order. */
  readonly desc?: boolean;
}

export type KeyValue = string | number | Date;

/** Which slice a page query asks for. */
export type PageDirection = 'newest' | 'before' | 'after';

const CURSOR_VERSION = 'k1';

function encode(values: readonly KeyValue[]): string {
  const plain = values.map((value) => (value instanceof Date ? value.toISOString() : value));
  return `${CURSOR_VERSION}.${Buffer.from(JSON.stringify(plain)).toString('base64url')}`;
}

function decode(cursor: string, keys: readonly SortKey[]): KeyValue[] {
  const malformed = () => validation('Malformed cursor.');
  const [version, payload, extra] = cursor.split('.');
  if (version !== CURSOR_VERSION || payload === undefined || extra !== undefined) throw malformed();
  let values: unknown;
  try {
    values = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    throw malformed();
  }
  if (!Array.isArray(values) || values.length !== keys.length) throw malformed();
  return keys.map((key, index) => {
    const value: unknown = values[index];
    switch (key.kind) {
      case 'int':
        if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw malformed();
        return value;
      case 'timestamp': {
        if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw malformed();
        return new Date(value);
      }
      case 'uuid':
        if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value)) throw malformed();
        return value;
      case 'text':
        if (typeof value !== 'string') throw malformed();
        return value;
    }
  });
}

/** A cursor for a row's sort key, for a collection that pages its own way (../../features/sessions/message-pages.ts). */
export const cursorOf = (values: readonly KeyValue[]): string => encode(values);

/** A cursor's sort-key values, in `keys`' order (`validation` when it is malformed). */
export const cursorValues = (cursor: string, keys: readonly SortKey[]): KeyValue[] => decode(cursor, keys);

const refOf = (key: SortKey): RawBuilder<unknown> => (typeof key.ref === 'string' ? sql.ref(key.ref) : key.ref);

const literal = (value: KeyValue): RawBuilder<unknown> => sql`${value}`;

/** `item` comes after (`newer`) / before the cursor's position in the collection's ascending order. */
function beyond(keys: readonly SortKey[], values: readonly KeyValue[], newer: boolean): RawBuilder<SqlBool> {
  const branches = keys.map((key, index) => {
    const equal = keys.slice(0, index).map((prior, priorIndex) => {
      const value = values[priorIndex];
      if (value === undefined) throw validation('Malformed cursor.');
      return sql`${refOf(prior)} = ${literal(value)}`;
    });
    const value = values[index];
    if (value === undefined) throw validation('Malformed cursor.');
    const ascending = newer !== (key.desc === true);
    const compare = ascending ? sql`${refOf(key)} > ${literal(value)}` : sql`${refOf(key)} < ${literal(value)}`;
    return sql.join([...equal, compare], sql` and `);
  });
  return sql<SqlBool>`(${sql.join(
    branches.map((branch) => sql`(${branch})`),
    sql` or `,
  )})`;
}

/** The ORDER BY of a slice: ascending for `after`, descending (then reversed) for `newest` and `before`. */
export function orderOf(keys: readonly SortKey[], direction: PageDirection): RawBuilder<unknown> {
  const reverse = direction !== 'after';
  return sql.join(
    keys.map((key) => {
      const descending = (key.desc === true) !== reverse;
      return sql`${refOf(key)} ${sql.raw(descending ? 'desc' : 'asc')}`;
    }),
  );
}

export interface PageFetch {
  /** Restricts to the slice (true for the newest page). */
  readonly where: RawBuilder<SqlBool>;
  /** ORDER BY for the slice. */
  readonly order: RawBuilder<unknown>;
  /** Rows to fetch (one more than the page, to know whether more exist). */
  readonly limit: number;
}

/**
 * One page of a collection. `fetch` runs the query with the slice's condition, order and limit; `keyOf` reads a
 * row's sort key (same order as `keys`). The side a page came from always gets a cursor back (the cursor's own row
 * lies there), the side it read toward only when more rows remain.
 */
export async function keysetPage<Row, Item>(
  query: PageQuery,
  keys: readonly SortKey[],
  fetch: (slice: PageFetch) => Promise<readonly Row[]>,
  keyOf: (row: Row) => readonly KeyValue[],
  toItem: (row: Row) => Item | Promise<Item>,
): Promise<CursorPage<Item>> {
  if (query.limit < 1) throw validation('limit must be 1 or more.');
  if (query.before !== undefined && query.after !== undefined) throw validation('Send before or after, not both.');
  const limit = Math.min(query.limit, MAX_PAGE_LIMIT);
  const direction: PageDirection =
    query.before !== undefined ? 'before' : query.after !== undefined ? 'after' : 'newest';
  const cursor = query.before ?? query.after;
  const values = cursor === undefined ? undefined : decode(cursor, keys);
  const where = values === undefined ? sql<SqlBool>`1 = 1` : beyond(keys, values, direction === 'after');
  const rows = await fetch({ where, order: orderOf(keys, direction), limit: limit + 1 });
  const more = rows.length > limit;
  const slice = rows.slice(0, limit);
  const ascending = direction === 'after' ? slice : [...slice].reverse();
  const first = ascending[0];
  const last = ascending.at(-1);
  let olderExists: boolean;
  let newerExists: boolean;
  if (direction === 'after') {
    newerExists = more;
    olderExists = true; // the cursor's own neighbour is older
  } else if (direction === 'before') {
    olderExists = more;
    newerExists = true;
  } else {
    olderExists = more;
    newerExists = false;
  }
  // An empty slice past a cursor: the gap stays where it was, on both sides.
  if (first === undefined || last === undefined) {
    return {
      data: [],
      prevCursor: direction === 'after' && cursor !== undefined ? cursor : null,
      nextCursor: direction === 'before' && cursor !== undefined ? cursor : null,
    };
  }
  return {
    data: await Promise.all(ascending.map(toItem)),
    prevCursor: olderExists ? encode(keyOf(first)) : null,
    nextCursor: newerExists ? encode(keyOf(last)) : null,
  };
}
