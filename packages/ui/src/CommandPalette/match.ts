/**
 * The CommandPalette's default filter: a forgiving fuzzy match. Every character the user typed must appear in
 * order (case- and accent-insensitive) in the item's title, hint or one of its keywords: "nwch" finds
 * "New chat", "set" finds "Settings". Whitespace in the query separates words that must each match.
 */
import type { CommandPaletteItem } from '../types.ts';

/** Lower case without diacritics ("Café" → "cafe"), so accents never block a match. */
const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase();

/** Whether `needle`'s characters appear in `haystack` in order (a subsequence). */
export function isSubsequence(needle: string, haystack: string): boolean {
  // Code units on both sides: a character outside the BMP is two units in each, so it still matches in order.
  let at = 0;
  for (let index = 0; index < haystack.length && at < needle.length; index += 1) {
    if (haystack[index] === needle[at]) at += 1;
  }
  return at === needle.length;
}

export function matchCommand(item: CommandPaletteItem, query: string): boolean {
  const fields = [item.title, item.hint ?? '', ...(item.keywords ?? [])].map(fold);
  return fold(query)
    .split(/\s+/)
    .filter((word) => word !== '')
    .every((word) => fields.some((field) => isSubsequence(word, field)));
}
