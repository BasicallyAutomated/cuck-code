/** The online repositories panel's small text rules. */

/** What an address is called when the person gave no name: its last part (`…/you/your-app.git` → `your-app`). */
export function nameOf(url: string): string {
  const parts = url
    .trim()
    .replace(/[?#].*$/, '')
    .split('/')
    .filter(Boolean);
  const last = parts.at(-1)?.replace(/\.git$/i, '') ?? '';
  return (last === '' ? url.trim() : last).slice(0, 80);
}

/** The address as a person reads it: no scheme, no `.git`. */
export const shortUrl = (url: string): string => url.replace(/^https?:\/\//i, '').replace(/\.git$/i, '');

/** At most `max` files in a row, then a mark that there are more. */
export const fileList = (files: readonly string[], max = 12): string =>
  files.slice(0, max).join(', ') + (files.length > max ? ', …' : '');
