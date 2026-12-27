/**
 * The docs search: a static index built with the site (search-index.json) and a tiny scorer the browser runs over
 * it. No library: the index is a few hundred kB at most, and every word of a query must match the start of a
 * word in the page (title, headings or text), title and heading matches ranking first.
 * Shared by the build (buildSearchIndex) and the client (src/client/search.ts); dependency-free.
 */

export interface SearchEntry {
  readonly url: string;
  readonly title: string;
  /** The docs group it belongs to (a label). */
  readonly group: string;
  readonly headings: readonly string[];
  readonly text: string;
}

export interface SearchHit {
  readonly entry: SearchEntry;
  readonly score: number;
  /** A short excerpt around the first match in the text, or the start of the text. */
  readonly snippet: string;
}

/** Longest text kept per page (the index stays small; long pages still match on their first part and headings). */
export const MAX_TEXT = 6000;
const SNIPPET = 160;

export function terms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term.length > 0);
}

function words(text: string): string[] {
  return terms(text);
}

/** How many of the field's words start with `term`. */
function count(fieldWords: readonly string[], term: string): number {
  let hits = 0;
  for (const word of fieldWords) if (word.startsWith(term)) hits++;
  return hits;
}

function snippetOf(text: string, query: readonly string[]): string {
  const lower = text.toLowerCase();
  let at = -1;
  for (const term of query) {
    const index = lower.search(new RegExp(`(^|[^\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u'));
    if (index !== -1 && (at === -1 || index < at)) at = index;
  }
  const start = Math.max(0, at - SNIPPET / 4);
  const piece = text.slice(start, start + SNIPPET).trim();
  return `${start > 0 ? '…' : ''}${piece}${start + SNIPPET < text.length ? '…' : ''}`;
}

export function search(index: readonly SearchEntry[], query: string, limit = 20): SearchHit[] {
  const query_ = terms(query);
  if (query_.length === 0) return [];
  const hits: SearchHit[] = [];
  for (const entry of index) {
    const title = words(entry.title);
    const headings = words(entry.headings.join(' '));
    const text = words(entry.text);
    let score = 0;
    let all = true;
    for (const term of query_) {
      const inTitle = count(title, term);
      const inHeadings = count(headings, term);
      const inText = count(text, term);
      if (inTitle + inHeadings + inText === 0) {
        all = false;
        break;
      }
      score += inTitle * 10 + inHeadings * 4 + Math.min(inText, 10);
    }
    if (all) hits.push({ entry, score, snippet: snippetOf(entry.text, query_) });
  }
  return hits.sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title)).slice(0, limit);
}
