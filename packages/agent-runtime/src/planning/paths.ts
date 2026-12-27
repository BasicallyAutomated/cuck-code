/** Root-relative path hygiene shared by the plan, the tripwires and the scope check. */

/** Normalizes `a\b/./c//d` to `a/b/c/d`; null for an absolute path, a drive, a `..` escape or an empty one. */
export function normalizeRelative(path: string): string | null {
  const unified = path.replaceAll('\\', '/').trim();
  if (unified === '' || unified.startsWith('/') || /^[A-Za-z]:/.test(unified)) return null;
  const out: string[] = [];
  for (const part of unified.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') return null;
    out.push(part);
  }
  return out.length === 0 ? null : out.join('/');
}

/** A root-relative glob (`**`, `*`, `?`) as a regular expression; `**` crosses folders, `*` does not. */
export function globToRegExp(glob: string): RegExp {
  let source = '';
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob.charAt(i);
    if (char === '*') {
      if (glob.charAt(i + 1) === '*') {
        i += 1;
        if (glob.charAt(i + 1) === '/') {
          i += 1;
          source += '(?:.*/)?';
        } else source += '.*';
      } else source += '[^/]*';
    } else if (char === '?') source += '[^/]';
    else source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`);
}

export function matchesGlob(glob: string, path: string): boolean {
  const normalized = normalizeRelative(path);
  return normalized !== null && globToRegExp(glob).test(normalized);
}
