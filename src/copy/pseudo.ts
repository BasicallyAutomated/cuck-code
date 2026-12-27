/**
 * The pseudo-locale: the English catalog with every string marked and stretched, so a screen shows at a glance
 * which text does NOT come from the catalog (it lacks the ⟦…⟧ marks) and whether layouts survive longer copy
 * (about 30% longer, roughly what German or Finnish need). `{placeholders}` stay intact, so `t()` still fills
 * them; the filled-in values (numbers, dates, names) are not marked.
 *
 * Dev and e2e builds only: `?pseudo` on any URL turns it on for that page load (src/dev/pseudo-locale.ts);
 * tests/e2e/shell/pseudo-locale.spec.ts runs every route with it.
 */

/** The dev/e2e URL switch (`?pseudo`, any value). */
export const PSEUDO_PARAM = 'pseudo';

/** Opening and closing marks: rare in real copy, so any text without them is not from the catalog. */
export const PSEUDO_OPEN = '⟦';
export const PSEUDO_CLOSE = '⟧';
/** How much longer each string gets (of its own visible characters). */
const STRETCH = 0.3;
/** Padding character: wide enough to matter for layout, obviously not English. */
const PAD = '·';

const ACCENTED: Readonly<Record<string, string>> = {
  a: 'á',
  c: 'ç',
  e: 'é',
  i: 'í',
  n: 'ñ',
  o: 'ó',
  u: 'ú',
  y: 'ý',
  A: 'Å',
  C: 'Ç',
  E: 'É',
  I: 'Í',
  N: 'Ñ',
  O: 'Ö',
  U: 'Ü',
  Y: 'Ý',
};

const PLACEHOLDER = /(\{\w+\})/;

/** One catalog string in the pseudo-locale: accented, padded by ~30% and marked; `{placeholders}` untouched. */
export function pseudoString(text: string): string {
  if (text.trim() === '') return text;
  const parts = text.split(PLACEHOLDER);
  const body = parts
    .map((part, index) => (index % 2 === 1 ? part : part.replace(/[A-Za-z]/g, (char) => ACCENTED[char] ?? char)))
    .join('');
  const visible = parts.filter((_, index) => index % 2 === 0).join('').length;
  return `${PSEUDO_OPEN}${body}${PAD.repeat(Math.ceil(visible * STRETCH))}${PSEUDO_CLOSE}`;
}

/** The whole catalog (any nesting of objects and strings) in the pseudo-locale, same shape. */
export function pseudoCatalog<T>(catalog: T): T {
  const convert = (node: unknown): unknown => {
    if (typeof node === 'string') return pseudoString(node);
    if (Array.isArray(node)) return node.map(convert);
    if (typeof node === 'object' && node !== null) {
      return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, convert(value)]));
    }
    return node;
  };
  return convert(catalog) as T;
}
