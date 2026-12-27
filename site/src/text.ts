/** Copy helpers: placeholders, plurals, slugs. */

/** Fills `{name}` placeholders; an unknown placeholder is a build error (a typo never ships as `{nmae}`). */
export function fill(template: string, params: Readonly<Record<string, string | number>> = {}): string {
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`[site] copy "${template}" needs {${name}}`);
    return String(value);
  });
}

/** `{ one, other }` copy for a count, by the locale's plural rules. */
export function plural(locale: string, forms: { readonly one: string; readonly other: string }, count: number): string {
  const form = new Intl.PluralRules(locale).select(count) === 'one' ? forms.one : forms.other;
  return fill(form, { count: new Intl.NumberFormat(locale).format(count) });
}

/**
 * Heading ids the way GitHub writes them (lower case, punctuation dropped, spaces to hyphens), so a link written
 * for the repo (`verify-your-backend.md#writes`) lands on the same heading on the site. `seen` de-duplicates.
 */
export function slugify(text: string, seen?: Map<string, number>): string {
  const base = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
  if (seen === undefined) return base;
  const count = seen.get(base) ?? 0;
  seen.set(base, count + 1);
  return count === 0 ? base : `${base}-${String(count)}`;
}
