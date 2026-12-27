/** Where a search query occurs in a line, the way the server matched it (SearchResults' highlight). */

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Where the query occurs in a line: [start, end) pairs, in order; none for an empty or invalid pattern. */
export function matchRanges(
  line: string,
  query: string,
  options: { readonly regex?: boolean; readonly caseSensitive?: boolean } = {},
): [number, number][] {
  if (query === '') return [];
  let pattern: RegExp;
  try {
    pattern = new RegExp(
      options.regex === true ? query : escapeRegExp(query),
      options.caseSensitive === true ? 'g' : 'gi',
    );
  } catch {
    return [];
  }
  const ranges: [number, number][] = [];
  for (let match = pattern.exec(line); match !== null; match = pattern.exec(line)) {
    if (match[0] === '') {
      // An empty match (`a*`) would loop forever and highlights nothing.
      pattern.lastIndex += 1;
      continue;
    }
    ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}
