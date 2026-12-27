/**
 * System rules (design § 7.1): how a path belongs to a system. Pure.
 *
 *   path-glob     `apps/server/src/modules/launchsite/**`: home (or touches) for every path it matches
 *   path-exclude  a path it matches is never this system's by a path rule, whatever else matches
 *   name-pattern  a glob with `{name}`, filled with the system's key and each alias (`sampleshop/api/{name}_routes.py`)
 *   import-spec   a file importing a specifier it matches touches the system (`@autohub/shared*`)
 *
 * Globs: `**` any number of segments, `*` within a segment, `?` one character, `{a,b}` alternatives. A rule's
 * SPECIFICITY is how many literal segments come before its first wildcard: a file's home is the system of its most
 * specific matching home rule, so `apps/server/src/modules/launchsite/**` beats `apps/server/**`.
 */
import type { SystemRole, SystemRuleKind } from '../../../../src/api/contract/knowledge-index.ts';

export interface RuleLike {
  readonly kind: SystemRuleKind;
  readonly pattern: string;
  readonly role: SystemRole;
  readonly source: 'detected' | 'person';
}

const cache = new Map<string, RegExp>();

function escape(value: string): string {
  return value.replace(/[.+^$()|[\]\\]/g, '\\$&');
}

/** The regular expression a glob compiles to (cached). */
export function globRegExp(glob: string): RegExp {
  const known = cache.get(glob);
  if (known !== undefined) return known;
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i] ?? '';
    if (char === '*') {
      if (glob[i + 1] === '*') {
        // `**/` matches zero or more whole segments; a trailing `**` matches the rest.
        const slash = glob[i + 2] === '/';
        out += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else out += '[^/]*';
    } else if (char === '?') out += '[^/]';
    else if (char === '{') {
      const end = glob.indexOf('}', i);
      if (end < 0) out += '\\{';
      else {
        out += `(?:${glob
          .slice(i + 1, end)
          .split(',')
          .map(escape)
          .join('|')})`;
        i = end;
      }
    } else out += escape(char);
  }
  const compiled = new RegExp(`^${out}$`);
  cache.set(glob, compiled);
  return compiled;
}

export function matchesGlob(glob: string, path: string): boolean {
  return globRegExp(glob).test(path);
}

/** Literal segments before the first wildcard (`a/b/**` → 2; `**` → 0); a literal path is most specific. */
export function specificity(glob: string): number {
  const segments = glob.split('/');
  let count = 0;
  for (const segment of segments) {
    if (/[*?{]/.test(segment)) return count;
    count += 1;
  }
  return count + 100;
}

/** The globs a name pattern stands for in one system: `{name}` filled with its key and each alias. */
export function expandNamePattern(pattern: string, names: readonly string[]): string[] {
  return [...new Set(names.map((name) => pattern.split('{name}').join(name)))];
}

/** The path globs a system's rules give (name patterns expanded), by role, and its exclusions. */
export function pathGlobsOf(
  rules: readonly RuleLike[],
  names: readonly string[],
): {
  readonly home: readonly { readonly glob: string; readonly source: 'detected' | 'person' }[];
  readonly touches: readonly { readonly glob: string; readonly source: 'detected' | 'person' }[];
  readonly exclude: readonly string[];
} {
  const home: { glob: string; source: 'detected' | 'person' }[] = [];
  const touches: { glob: string; source: 'detected' | 'person' }[] = [];
  const exclude: string[] = [];
  for (const rule of rules) {
    const globs =
      rule.kind === 'name-pattern'
        ? expandNamePattern(rule.pattern, names)
        : rule.kind === 'import-spec'
          ? []
          : [rule.pattern];
    for (const glob of globs) {
      if (rule.kind === 'path-exclude') exclude.push(glob);
      else (rule.role === 'home' ? home : touches).push({ glob, source: rule.source });
    }
  }
  return { home, touches, exclude };
}

/** The normalized system key: lower case, `[a-z0-9:.-]`, separators as `-`, at most 80 characters. */
export function normalizeKey(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[\s_/]+/g, '-')
    .replace(/[^a-z0-9:.-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

/** What two names must share to be one system (`launch-site` ≡ `launchsite` ≡ `LaunchSite`, `the-depo` ≡ `thedepo`). */
export function joinKey(value: string): string {
  const bare = value
    .toLowerCase()
    .replace(/[\s_\-.]+/g, '')
    .replace(/[^a-z0-9:]/g, '');
  // A leading `the` goes whether a separator followed it or not (`the-depo` and `thedepo`), but only from a name
  // long enough that what is left still names something (`theme` stays `theme`).
  return bare.startsWith('the') && bare.length >= 7 ? bare.slice(3) : bare;
}

/**
 * The FTS token of a system (`sys_launchsite`, `sys_plugin_tabletop`): the index's one definition
 * (../index/header.ts). Keys differing only in `-`, `.` or `:` share a token, so a base never holds two such keys
 * (./catalogue.ts refuses or joins them).
 */
export { systemToken } from '../index/header.ts';
