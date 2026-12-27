/**
 * What an import leaves behind (A2d.2): the project's own `.gitignore` files (each one for its folder and below, the
 * way git reads them) plus a default list of dependency folders, build output and caches that are never worth
 * importing even when a project forgot to ignore them. `.git` itself is never ignored: an existing repository keeps
 * its whole history.
 *
 * The matcher follows gitignore(5) for what projects actually write: blank lines and `#` comments, `\#` / `\!`
 * escapes, `!` re-includes, a trailing `/` for folders only, a pattern with a slash anchored to its file's folder and
 * one without matching a name at any depth, `*`, `?`, `[…]` and `**` (leading, trailing and in the middle). The last
 * matching rule wins, and the walk never descends into an ignored folder, so (as in git) a file cannot be re-included
 * from inside a folder that is itself excluded.
 */

/** Never imported: dependencies, build output, caches and editor or OS litter. */
export const DEFAULT_IGNORES: readonly string[] = [
  'node_modules/',
  'bower_components/',
  'jspm_packages/',
  '.pnpm-store/',
  '.yarn/cache/',
  '.yarn/unplugged/',
  'dist/',
  'build/',
  'target/',
  '.next/',
  '.nuxt/',
  '.output/',
  '.svelte-kit/',
  '.turbo/',
  '.parcel-cache/',
  '.cache/',
  '.vite/',
  'coverage/',
  '.nyc_output/',
  '__pycache__/',
  '*.pyc',
  '.pytest_cache/',
  '.mypy_cache/',
  '.ruff_cache/',
  '.tox/',
  '.venv/',
  'venv/',
  '.gradle/',
  '.terraform/',
  '.DS_Store',
  'Thumbs.db',
  // Claude Code's own worktree copies of the repo (each a linked checkout; a repo often lists them only in
  // .git/info/exclude, which a plain folder copy may not have).
  '/.claude/worktrees/',
];

interface Rule {
  readonly negate: boolean;
  readonly directoryOnly: boolean;
  /** Matched against the path relative to `base` (anchored) or against the name alone. */
  readonly regex: RegExp;
  readonly anchored: boolean;
  /** The folder whose `.gitignore` holds it ('' for the root and for the defaults). */
  readonly base: string;
}

function escapeChar(char: string): string {
  return /[.+^${}()|\\]/.test(char) ? `\\${char}` : char;
}

/** A glob (gitignore flavour) as a regular expression over a whole relative path. */
function globToRegex(glob: string): RegExp {
  let out = '';
  for (let index = 0; index < glob.length; index++) {
    const char = glob[index] ?? '';
    if (char === '*') {
      if (glob[index + 1] === '*') {
        const before = index === 0 || glob[index - 1] === '/';
        const after = glob[index + 2] === '/' || index + 2 === glob.length;
        if (before && after) {
          if (glob[index + 2] === '/') {
            out += '(?:.*/)?';
            index += 2;
          } else {
            out += '.*';
            index += 1;
          }
          continue;
        }
      }
      out += '[^/]*';
    } else if (char === '?') out += '[^/]';
    else if (char === '[') {
      const close = glob.indexOf(']', index + 2);
      if (close < 0) out += '\\[';
      else {
        let body = glob.slice(index + 1, close).replace(/\\/g, '\\\\');
        if (body.startsWith('!')) body = `^${body.slice(1)}`;
        out += `[${body}]`;
        index = close;
      }
    } else if (char === '\\' && index + 1 < glob.length) {
      index += 1;
      out += escapeChar(glob[index] ?? '');
    } else out += escapeChar(char);
  }
  return new RegExp(`^${out}$`);
}

/** The rules of one `.gitignore` (or of the default list) whose folder is `base`. */
export function parseIgnore(text: string, base = ''): Rule[] {
  const rules: Rule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.replace(/(?<!\\)\s+$/, '');
    if (line === '' || line.startsWith('#')) continue;
    let negate = false;
    if (line.startsWith('!')) {
      negate = true;
      line = line.slice(1);
    } else if (line.startsWith('\\!') || line.startsWith('\\#')) line = line.slice(1);
    let directoryOnly = false;
    if (line.endsWith('/')) {
      directoryOnly = true;
      line = line.replace(/\/+$/, '');
    }
    if (line === '') continue;
    const anchored = line.includes('/');
    if (line.startsWith('/')) line = line.slice(1);
    rules.push({ negate, directoryOnly, regex: globToRegex(line), anchored, base });
  }
  return rules;
}

const DEFAULT_RULES = parseIgnore(DEFAULT_IGNORES.join('\n'));

/** Whether `relative` (from the import's root) is ignored, given every rule that applies on its way down. */
export class IgnoreMatcher {
  private readonly rules: Rule[];

  constructor(useDefaults = true, rules: readonly Rule[] = []) {
    this.rules = [...(useDefaults ? DEFAULT_RULES : []), ...rules];
  }

  /** A matcher that also holds the `.gitignore` found in folder `base` (relative to the root, '' for the root). */
  with(text: string, base: string): IgnoreMatcher {
    const next = new IgnoreMatcher(false, [...this.rules, ...parseIgnore(text, base)]);
    return next;
  }

  ignores(relative: string, isDirectory: boolean): boolean {
    if (relative === '.git' || relative.startsWith('.git/')) return false;
    let ignored = false;
    for (const rule of this.rules) {
      if (rule.directoryOnly && !isDirectory) continue;
      if (rule.base !== '' && !relative.startsWith(`${rule.base}/`)) continue;
      const local = rule.base === '' ? relative : relative.slice(rule.base.length + 1);
      const subject = rule.anchored ? local : (local.split('/').pop() ?? local);
      if (rule.regex.test(subject)) ignored = !rule.negate;
    }
    return ignored;
  }
}

/** The default list alone (what extraction applies before any `.gitignore` is read). */
export const defaultIgnores = new IgnoreMatcher(true);
