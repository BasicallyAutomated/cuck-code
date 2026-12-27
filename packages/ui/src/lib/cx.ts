/** Joins CSS-module class names, skipping falsy entries (`undefined` when nothing is left). */
export function cx(...parts: readonly (string | false | null | undefined)[]): string | undefined {
  let out = '';
  for (const part of parts) {
    if (!part) continue;
    out = out === '' ? part : `${out} ${part}`;
  }
  return out === '' ? undefined : out;
}
