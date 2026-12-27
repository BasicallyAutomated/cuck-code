/**
 * Glob patterns → regular expressions, over `/`-separated relative paths:
 *  `**` any number of directories (as a whole segment), `*` any characters but `/`, `?` one, `[abc]` / `[!abc]` a
 *  class, `{a,b}` alternatives (nestable). Everything else is literal.
 */
function escape(char: string): string {
  return /[.+^$()|\\/]/.test(char) ? `\\${char}` : char;
}

function translate(pattern: string): string {
  let out = '';
  let depth = 0;
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern.charAt(i);
    if (char === '*') {
      if (pattern.charAt(i + 1) === '*') {
        const atStart = i === 0 || pattern.charAt(i - 1) === '/';
        const atEnd = i + 2 === pattern.length || pattern.charAt(i + 2) === '/';
        if (atStart && atEnd) {
          // `**/` = zero or more directories; a final `**` = anything below.
          if (i + 2 === pattern.length) out += '.*';
          else {
            out += '(?:[^/]*/)*';
            i += 1;
          }
          i += 1;
          continue;
        }
      }
      out += '[^/]*';
    } else if (char === '?') out += '[^/]';
    else if (char === '[') {
      const close = pattern.indexOf(']', i + 2);
      if (close < 0) out += '\\[';
      else {
        let body = pattern.slice(i + 1, close);
        const negate = body.startsWith('!') || body.startsWith('^');
        if (negate) body = body.slice(1);
        out += `[${negate ? '^' : ''}${body.replace(/\\/g, '\\\\').replace(/\//g, '')}]`;
        i = close;
      }
    } else if (char === '{') {
      depth += 1;
      out += '(?:';
    } else if (char === '}' && depth > 0) {
      depth -= 1;
      out += ')';
    } else if (char === ',' && depth > 0) out += '|';
    else out += escape(char);
  }
  return out + ')'.repeat(depth);
}

/**
 * The folder every match of `pattern` lies under: its leading whole segments with no glob character (`*`, `?`, `[`,
 * `{`), never its last one. `.cuckcode/plans/*.md` → `.cuckcode/plans`; `**\/*.ts` or `*.md` → `''`. A walk for the
 * pattern starts there instead of at the top (2026-12-01: a plan lookup's `.cuckcode/plans/*.md` walked the whole
 * project, every worktree and `node_modules` included, into the 30 s tool timeout, so the plan read as none).
 */
export function literalDirOf(pattern: string): string {
  const segments = pattern.replace(/^\.\//, '').split('/').slice(0, -1);
  const literal: string[] = [];
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..' || /[*?[{]/.test(segment)) break;
    literal.push(segment);
  }
  return literal.join('/');
}

/**
 * How many levels below `literalDirOf(pattern)` a match can lie: its remaining segments, or undefined (any depth) when
 * one is `**` or a `{…}` holds a `/`. `LEDGER.md` → 1, `.cuckcode/plans/*.md` → 1, `src/*\/x.ts` → 2. A walk for the
 * pattern stops there (2026-12-02: the Progress board's `LEDGER.md` walked the whole project, 433,879 entries with
 * every worktree, to find one root file every 15 s, against the 30 s tool timeout).
 */
export function globDepthOf(pattern: string): number | undefined {
  const normal = pattern.replace(/^\.\//, '');
  if (normal.includes('**') || /\{[^}]*\//.test(normal)) return undefined;
  const dir = literalDirOf(normal);
  return normal.split('/').length - (dir === '' ? 0 : dir.split('/').length);
}

/** A matcher for whole root-relative paths. */
export function globToRegExp(pattern: string): RegExp {
  return new RegExp(`^${translate(pattern.replace(/^\.\//, ''))}$`);
}

/**
 * gitignore / ripgrep `--glob` style: a pattern without `/` matches a file's name at any depth; with one, the
 * path from the base.
 */
export function pathGlobMatcher(pattern: string): (relPath: string) => boolean {
  const anchored = pattern.includes('/');
  const regex = globToRegExp(anchored ? pattern.replace(/^\//, '') : pattern);
  return anchored
    ? (relPath) => regex.test(relPath)
    : (relPath) => regex.test(relPath.slice(relPath.lastIndexOf('/') + 1));
}
