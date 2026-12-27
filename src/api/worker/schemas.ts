/**
 * Shared runtime-schema building blocks. Each feature's schemas live with its HTTP routes in
 * `./http/<feature>.ts`; the TypeScript interfaces in src/api/contract stay the source of truth, and
 * tests/unit/api/schemas.test.ts proves each schema infers exactly its interface
 * (`expectTypeOf<z.infer<…>>().toEqualTypeOf<…>()`), so the two cannot drift.
 *
 * HttpBackend validates every response body, every SSE event and every realtime frame with these inside
 * api.worker (zod never reaches the main-thread bundle). Unknown object keys are stripped, not rejected, so
 * a server may add fields without breaking older clients. Enumerations come from `satisfies`-checked
 * tables: a missing member fails the type-equality test, an invented one fails to compile.
 */
import * as z from 'zod';
import { API_ERROR_CODES } from '../contract/index.ts';

/**
 * Ids are opaque strings (docs/api-contract.md), but HttpBackend puts them into URL paths, where '.' and
 * '..' are dot segments the URL parser resolves: such an id would address another endpoint, and an empty
 * one drops its segment. encodeURIComponent keeps dots, and percent-encoding them would not help (the
 * parser treats `%2e` as a dot), so these values are refused instead.
 */
export function isPathSafeId(value: string): boolean {
  return value !== '' && value !== '.' && value !== '..';
}

export const id = z.string().min(1).refine(isPathSafeId);
export const timestamp = z.iso.datetime({ offset: true });
export const count = z.number().int().nonnegative();
/**
 * A list of named features an ANSWER carries (capabilities): the ones this build knows, the rest dropped. A newer server
 * may name features an older app has never heard of (a desktop window behind its server); refusing the whole answer
 * for one unknown name broke whole screens ("An unexpected error occurred"). Request bodies stay strict.
 */
export const knownNames = <const T extends string>(names: readonly T[]) =>
  z
    .array(z.string())
    .readonly()
    .transform((list): readonly T[] => list.filter((name): name is T => (names as readonly string[]).includes(name)));
export const cursor = z.string().min(1);
/**
 * A project area's folder, or any root-relative folder in one (src/api/contract/areas.ts): POSIX, never absolute,
 * no backslash, no `.` or `..` segment, no trailing slash, never empty (the root is null, not `''`).
 */
export const areaPath = z
  .string()
  .min(1)
  .max(400)
  .regex(/^(?!\/)(?!.*\\)(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!.*\/$).+$/);

/** Every field of `shape` optional in the exactOptionalPropertyTypes sense (absent, never `undefined`). */
export function exactPartial<S extends Readonly<Record<string, z.ZodType>>>(
  shape: S,
): { [K in keyof S]: z.ZodExactOptional<S[K]> } {
  return Object.fromEntries(Object.entries(shape).map(([key, schema]) => [key, schema.exactOptional()])) as {
    [K in keyof S]: z.ZodExactOptional<S[K]>;
  };
}

export const apiErrorBodySchema = z
  .object({
    code: z.enum(API_ERROR_CODES),
    message: z.string(),
    retryable: z.boolean(),
    requestId: z.string(),
    retryAfterMs: z.number().int().nonnegative().exactOptional(),
  })
  .readonly();

export const apiErrorSchema = z.object({ error: apiErrorBodySchema }).readonly();

export function cursorPageSchema<T extends z.ZodType>(item: T) {
  return z
    .object({
      data: z.array(item).readonly(),
      prevCursor: cursor.nullable(),
      nextCursor: cursor.nullable(),
    })
    .readonly();
}

/**
 * A page query (contract PageQuery) as it arrives in a URL: every value is text, so `limit` is coerced. Servers
 * parse list endpoints' queries with it (and add their filters to `pageQueryShape`); limit bounds and cursors are
 * checked by the paging code, which answers `validation`.
 */
export const pageQueryShape = {
  limit: z.coerce.number().int(),
  ...exactPartial({ before: cursor, after: cursor }),
};

export const pageQuerySchema = z.object(pageQueryShape).readonly();

/** A `null` answer (204 or a JSON null): what endpoints typed `returns<null>()` validate with. */
export const nullSchema = z.null();

/** Content-free summary of a validation failure (paths and issue codes only, never values). */
export function describeIssues(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join('.')}:${issue.code}`).join(',');
}
