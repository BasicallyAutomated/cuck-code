/**
 * The search box grammar, shared by the client (it renders chips from the tokens) and the server (it filters with
 * them). Generic: a feature declares its operators in a `SearchOperatorTable` (mail's is `MAIL_SEARCH_OPERATORS` in
 * ./mail.ts) and this module only splits the text and checks each value against its declaration.
 *
 *   launch "release notes" from:sam -label:receipts subject:"q4 plan" after:2026/10/01
 *
 *  - words and `"quoted phrases"` are terms, matched as text;
 *  - `name:value` is an operator when `name` is declared (case-insensitive); `name:"a value"` quotes a value with
 *    spaces. An undeclared name is a plain word (`https://example.com`, `10:30` stay text);
 *  - `-` before a term or an operator excludes it (`-from:alerts`, `-"out of office"`); a lone `-` is a word;
 *  - terms combine with AND: every one must match.
 *
 * Values: `text` keeps what was typed; `enum` lower-cases and must be one of `values`; `date` takes `YYYY-MM-DD` or
 * `YYYY/MM/DD` and normalises it to `YYYY-MM-DD`. A value that fails its declaration stays a token (so the chip can
 * show it, marked) with `valid: false` and an issue. Pure, environment-neutral, no dependencies.
 */

/** How an operator's value is read. */
export type SearchOperatorKind = 'text' | 'enum' | 'date';

/** One operator a search box understands. */
export interface SearchOperatorSpec {
  readonly kind: SearchOperatorKind;
  /** `enum` only: the accepted values, lower-case. */
  readonly values?: readonly string[];
}

/** The operators of one search box, by name (lower-case). */
export type SearchOperatorTable = Readonly<Record<string, SearchOperatorSpec>>;

/** A word or a quoted phrase. `start`/`end` are offsets into the input (`end` exclusive), for chips and cursors. */
export interface SearchTermToken {
  readonly kind: 'term';
  readonly text: string;
  readonly negated: boolean;
  readonly quoted: boolean;
  readonly start: number;
  readonly end: number;
}

/** A `name:value` operator (`name` lower-case; `value` normalised for `enum` and `date`). */
export interface SearchOperatorToken {
  readonly kind: 'operator';
  readonly name: string;
  readonly value: string;
  readonly negated: boolean;
  readonly quoted: boolean;
  /** False when the value breaks its declaration (an issue says why); servers ignore invalid operators. */
  readonly valid: boolean;
  readonly start: number;
  readonly end: number;
}

export type SearchToken = SearchTermToken | SearchOperatorToken;

/**
 * `empty_value`: `from:` with nothing after it. `invalid_value`: an enum value it does not declare. `invalid_date`:
 * not a real `YYYY-MM-DD` / `YYYY/MM/DD` date. `unclosed_quote`: a `"` without its pair (the rest is taken as typed).
 */
export type SearchIssueCode = 'empty_value' | 'invalid_value' | 'invalid_date' | 'unclosed_quote';

export interface SearchIssue {
  readonly code: SearchIssueCode;
  readonly start: number;
  readonly end: number;
}

export interface ParsedSearch {
  readonly tokens: readonly SearchToken[];
  readonly issues: readonly SearchIssue[];
}

const SPACE = /\s/;
const NAME = /^[a-z_]+$/i;
const DATE = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/;

/** `YYYY-MM-DD` for a real calendar date written `YYYY-MM-DD` or `YYYY/MM/DD`, else null. */
export function normalizeSearchDate(text: string): string | null {
  const match = DATE.exec(text);
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

interface Scanned {
  readonly text: string;
  readonly quoted: boolean;
  readonly end: number;
  readonly unclosed: boolean;
}

/** Reads a quoted run starting at `at` (on the `"`), or a bare run up to the next space. */
function scan(input: string, at: number): Scanned {
  if (input[at] === '"') {
    const close = input.indexOf('"', at + 1);
    if (close < 0) return { text: input.slice(at + 1), quoted: true, end: input.length, unclosed: true };
    return { text: input.slice(at + 1, close), quoted: true, end: close + 1, unclosed: false };
  }
  let end = at;
  while (end < input.length && !SPACE.test(input[end] ?? '')) end += 1;
  return { text: input.slice(at, end), quoted: false, end, unclosed: false };
}

/** Splits `input` into terms and declared operators (see the module comment). Never throws. */
export function parseSearchQuery(input: string, operators: SearchOperatorTable): ParsedSearch {
  const tokens: SearchToken[] = [];
  const issues: SearchIssue[] = [];
  let at = 0;
  while (at < input.length) {
    if (SPACE.test(input[at] ?? '')) {
      at += 1;
      continue;
    }
    const start = at;
    const next = input[at + 1];
    const negated = input[at] === '-' && next !== undefined && !SPACE.test(next);
    const body = negated ? at + 1 : at;

    const colon = input[body] === '"' ? -1 : input.indexOf(':', body);
    const word = scan(input, body);
    const name = colon > body && colon < word.end ? input.slice(body, colon).toLowerCase() : '';
    const spec = NAME.test(name) ? operators[name] : undefined;

    if (spec !== undefined) {
      const value = colon + 1 < input.length && !SPACE.test(input[colon + 1] ?? '') ? scan(input, colon + 1) : null;
      const end = value?.end ?? colon + 1;
      if (value?.unclosed === true) issues.push({ code: 'unclosed_quote', start, end });
      const raw = value?.text.trim() ?? '';
      let normalized = raw;
      let valid = raw !== '';
      if (!valid) {
        issues.push({ code: 'empty_value', start, end });
      } else if (spec.kind === 'enum') {
        normalized = raw.toLowerCase();
        valid = spec.values?.includes(normalized) ?? false;
        if (!valid) issues.push({ code: 'invalid_value', start, end });
      } else if (spec.kind === 'date') {
        const date = normalizeSearchDate(raw);
        valid = date !== null;
        normalized = date ?? raw;
        if (!valid) issues.push({ code: 'invalid_date', start, end });
      }
      tokens.push({
        kind: 'operator',
        name,
        value: normalized,
        negated,
        quoted: value?.quoted ?? false,
        valid,
        start,
        end,
      });
      at = end;
      continue;
    }

    if (word.unclosed) issues.push({ code: 'unclosed_quote', start, end: word.end });
    if (word.text.trim() !== '') {
      tokens.push({ kind: 'term', text: word.text, negated, quoted: word.quoted, start, end: word.end });
    }
    at = Math.max(word.end, at + 1);
  }
  return { tokens, issues };
}

const needsQuotes = (text: string): boolean => text === '' || /[\s"]/.test(text) || text.startsWith('-');

/** Writes tokens back as query text (the inverse of `parseSearchQuery` for valid input): chips → the search box. */
export function formatSearchQuery(tokens: readonly SearchToken[]): string {
  return tokens
    .map((token) => {
      const sign = token.negated ? '-' : '';
      if (token.kind === 'term') {
        const text = token.text.replaceAll('"', '');
        return `${sign}${token.quoted || needsQuotes(text) ? `"${text}"` : text}`;
      }
      const value = token.value.replaceAll('"', '');
      return `${sign}${token.name}:${token.quoted || needsQuotes(value) ? `"${value}"` : value}`;
    })
    .join(' ');
}

/** The operator tokens named `name` that are valid and not negated (what most filters read). */
export function searchOperatorValues(parsed: ParsedSearch, name: string): string[] {
  return parsed.tokens.flatMap((token) =>
    token.kind === 'operator' && token.name === name && token.valid && !token.negated ? [token.value] : [],
  );
}
