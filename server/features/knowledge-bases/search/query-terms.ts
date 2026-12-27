/**
 * A person's or an agent's words as an FTS5 query (docs/architecture/knowledge-index.md › Search): the same splitting
 * the index applies (identifiers by their parts and their joined form, never stemmed), every term quoted (so no FTS5
 * operator survives from the input), the terms OR-ed, a few very common words dropped. A scope is ANDed INSIDE the
 * query: the bases' tokens (any of them) and, for a system scope, `systems:` tokens with any-of or all-of semantics.
 */
import { baseToken, identifierParts, systemToken } from '../index/header.ts';

const STOPWORDS = new Set(
  (
    'a an and are as at be by can do does for from has have how i in into is it its me my of on or our so that the ' +
    'their them then there these this to use used uses was we what when where which who why will with you your ' +
    'where s t'
  ).split(' '),
);

/** The query's distinct terms: lower-case words and identifier parts, plus the joined form of each identifier. */
export function queryTerms(query: string, max = 32): string[] {
  const out = new Set<string>();
  for (const match of query.matchAll(/[\p{L}\p{N}_$][\p{L}\p{N}_$.\-/]*/gu)) {
    const raw = match[0].replace(/[.\-/]+$/, '');
    const parts = identifierParts(raw);
    if (parts.length > 1) out.add(parts.join(''));
    for (const part of parts) if (!STOPWORDS.has(part) && part.length > 1) out.add(part);
    if (parts.length === 0) {
      const word = raw.toLowerCase();
      if (!STOPWORDS.has(word)) out.add(word);
    }
    if (out.size >= max) break;
  }
  return [...out];
}

/** The identifier-shaped words of the query, as written (`stampCosts`, `_PacerClock`, `safe_on`): symbol lookups. */
export function identifierWords(query: string): string[] {
  const out = new Set<string>();
  for (const match of query.matchAll(/[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*/g)) {
    const word = match[0];
    if (word.length < 3) continue;
    if (/[a-z][A-Z]|[A-Z]{2,}|_|\$|\./.test(word) || /^[A-Z][a-z]+[A-Z]/.test(word)) out.add(word);
  }
  return [...out];
}

/** File-name or path-shaped words (`router.ts`, `modules/auth`, `CLAUDE.md`). */
export function pathWords(query: string): string[] {
  const out = new Set<string>();
  for (const match of query.matchAll(/[A-Za-z0-9_\-./]+/g)) {
    const word = match[0].replace(/^[./]+|[./]+$/g, '');
    if (word.length >= 4 && (/\.[a-z0-9]{1,5}$/i.test(word) || word.includes('/'))) out.add(word);
  }
  return [...out];
}

const quote = (term: string) => `"${term.replace(/"/g, '""')}"`;

export interface FtsScope {
  readonly baseIds: readonly string[];
  /** System keys (already resolved), for every base of `baseIds` unless `systemsByBase` says otherwise. */
  readonly systems: readonly string[];
  readonly match: 'any' | 'all';
  /**
   * Per base, the keys its scope resolved to (a search over several bases): a base with keys is scoped by them, a
   * base absent from the map is searched whole. Absent: `systems` applies to every base.
   */
  readonly systemsByBase?: ReadonlyMap<string, readonly string[]>;
}

const baseClause = (id: string) => `systems : ${quote(baseToken(id))}`;
const anyBase = (ids: readonly string[]) => `(${ids.map(baseClause).join(' OR ')})`;

function systemsClause(keys: readonly string[], match: 'any' | 'all'): string {
  const tokens = keys.map((key) => `systems : ${quote(systemToken(key))}`);
  return match === 'all' ? tokens.join(' AND ') : `(${tokens.join(' OR ')})`;
}

/** The FTS5 MATCH expression, or null when the query has no searchable word. */
export function ftsQuery(terms: readonly string[], scope: FtsScope): string | null {
  if (terms.length === 0 || scope.baseIds.length === 0) return null;
  const words = `(${terms.map(quote).join(' OR ')})`;
  if (scope.systemsByBase === undefined) {
    if (scope.systems.length === 0) return `${words} AND ${anyBase(scope.baseIds)}`;
    return `${words} AND ${anyBase(scope.baseIds)} AND ${systemsClause(scope.systems, scope.match)}`;
  }
  const byBase = scope.systemsByBase;
  const open = scope.baseIds.filter((id) => (byBase.get(id) ?? []).length === 0);
  const scoped = scope.baseIds.filter((id) => (byBase.get(id) ?? []).length > 0);
  const clauses = scoped.map((id) => `(${baseClause(id)} AND ${systemsClause(byBase.get(id) ?? [], scope.match)})`);
  if (open.length > 0) clauses.push(anyBase(open));
  return clauses.length === 1 ? `${words} AND ${clauses[0] ?? ''}` : `${words} AND (${clauses.join(' OR ')})`;
}
