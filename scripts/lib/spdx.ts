/**
 * SPDX licence expressions (https://spdx.github.io/spdx-spec/v2.3/SPDX-license-expressions/), parsed and judged
 * for `pnpm check:licenses` (scripts/licenses.ts). Small on purpose: the grammar is a few rules, and a parser we
 * own has no supply chain of its own.
 *
 * Grammar, loosest to tightest binding: `a OR b`, `a AND b`, `id WITH exception`, `id+`, `( … )`. Beyond the
 * spec it accepts what registries actually contain:
 *  - operators in any case (`mit or apache-2.0`), as npm and crates.io metadata often has them;
 *  - the legacy `/` separator of old Cargo manifests (`MIT/Apache-2.0`, `Apache-2.0 / MIT`) as OR;
 *  - a `+` suffix (`GPL-2.0+`), kept on the term, so `GPL-2.0+` never matches an allowlist entry `GPL-2.0`.
 * Identifiers are compared case-insensitively (SPDX matching rules) and returned in their canonical spelling
 * when the caller knows it (`canonical`). Anything that is not an expression (`SEE LICENSE IN LICENSE.md`, an
 * empty string, unbalanced parentheses) throws SpdxParseError: the caller reports it as an unknown licence.
 */

export type SpdxNode =
  | { readonly kind: 'term'; readonly term: string }
  | { readonly kind: 'and' | 'or'; readonly left: SpdxNode; readonly right: SpdxNode };

export class SpdxParseError extends Error {
  override readonly name = 'SpdxParseError';
}

type Token = { readonly type: 'id'; readonly value: string } | { readonly type: 'and' | 'or' | 'with' | '(' | ')' };

/** SPDX ids and exception ids: letters, digits, `.`, `-`, and an optional trailing `+` (or `LicenseRef-…`). */
const ID = /^[A-Za-z0-9][A-Za-z0-9.-]*\+?$/;

function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  // Parentheses and the legacy `/` are separators even without spaces around them.
  for (const raw of expression.replace(/([()/])/g, ' $1 ').split(/\s+/)) {
    if (raw === '') continue;
    const word = raw.toUpperCase();
    if (word === 'AND' || word === 'OR' || word === 'WITH') tokens.push({ type: word.toLowerCase() as 'and' });
    else if (raw === '/') tokens.push({ type: 'or' });
    else if (raw === '(' || raw === ')') tokens.push({ type: raw });
    else if (ID.test(raw)) tokens.push({ type: 'id', value: raw });
    else throw new SpdxParseError(`not an SPDX expression: "${expression}" (unexpected "${raw}")`);
  }
  if (tokens.length === 0) throw new SpdxParseError('empty licence expression');
  return tokens;
}

/**
 * Parses `expression` into a tree whose leaves are terms (`MIT`, `GPL-2.0+`, `Apache-2.0 WITH LLVM-exception`).
 * `canonical` maps a lower-cased id to its canonical spelling (ids it does not know keep their own spelling).
 */
export function parseSpdx(expression: string, canonical?: (lowerId: string) => string | undefined): SpdxNode {
  const tokens = tokenize(expression);
  let at = 0;
  const spell = (id: string): string => canonical?.(id.toLowerCase()) ?? id;
  const fail = (what: string): never => {
    throw new SpdxParseError(`not an SPDX expression: "${expression}" (${what})`);
  };

  const primary = (): SpdxNode => {
    const token = tokens[at];
    if (token === undefined) return fail('ends early');
    if (token.type === '(') {
      at += 1;
      const inner = or();
      if (tokens[at]?.type !== ')') fail('unbalanced parentheses');
      at += 1;
      return inner;
    }
    if (token.type !== 'id') return fail(`unexpected ${token.type.toUpperCase()}`);
    at += 1;
    let term = spell(token.value);
    if (tokens[at]?.type === 'with') {
      at += 1;
      const exception = tokens[at];
      if (exception?.type !== 'id') return fail('WITH needs an exception id');
      at += 1;
      term = `${term} WITH ${spell(exception.value)}`;
    }
    return { kind: 'term', term };
  };
  const and = (): SpdxNode => {
    let left = primary();
    while (tokens[at]?.type === 'and') {
      at += 1;
      left = { kind: 'and', left, right: primary() };
    }
    return left;
  };
  const or = (): SpdxNode => {
    let left = and();
    while (tokens[at]?.type === 'or') {
      at += 1;
      left = { kind: 'or', left, right: and() };
    }
    return left;
  };

  const tree = or();
  if (at !== tokens.length) fail(`unexpected "${JSON.stringify(tokens[at])}"`);
  return tree;
}

/** Every term in the expression, in order (duplicates removed). */
export function termsOf(node: SpdxNode): string[] {
  if (node.kind === 'term') return [node.term];
  return [...new Set([...termsOf(node.left), ...termsOf(node.right)])];
}

/**
 * The cheapest way to satisfy the expression with acceptable terms: the terms used (AND needs both sides, OR the
 * cheaper side) or null when no choice works. `cost(term)` is a term's price (undefined = not acceptable), so a
 * caller can prefer plain allowlisted licences over reviewed exceptions, and MIT over Apache-2.0 when a package
 * offers both (shorter notices).
 */
export function cheapestChoice(
  node: SpdxNode,
  cost: (term: string) => number | undefined,
): { readonly terms: readonly string[]; readonly cost: number } | null {
  if (node.kind === 'term') {
    const price = cost(node.term);
    return price === undefined ? null : { terms: [node.term], cost: price };
  }
  const left = cheapestChoice(node.left, cost);
  const right = cheapestChoice(node.right, cost);
  if (node.kind === 'and') {
    if (left === null || right === null) return null;
    return { terms: [...new Set([...left.terms, ...right.terms])], cost: left.cost + right.cost };
  }
  if (left === null) return right;
  if (right === null) return left;
  return right.cost < left.cost ? right : left;
}
