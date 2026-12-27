/**
 * Which tool calls a hook watches (A5.2). A matcher is one or more patterns joined by `|`; each is a tool's name or
 * its folder, with `*` for any run of characters: `write_file|edit_file`, `files`, `run_*`, `*`. Null (or `*`) is
 * every tool. Claude Code's matchers are regular expressions; a hook imported from one is checked by the same
 * `matcherProblem` before anyone can turn it on, and `Edit|Write`-style alternatives read the same here.
 */

const PATTERN = /^[A-Za-z0-9_.*-]+$/;

/** Why a matcher is not usable (null: it is). */
export function matcherProblem(matcher: string | null): string | null {
  if (matcher === null) return null;
  const parts = matcher.split('|').map((part) => part.trim());
  if (parts.some((part) => part === '')) return 'a matcher has an empty alternative';
  const bad = parts.find((part) => !PATTERN.test(part));
  return bad === undefined ? null : `"${bad}": use tool names, folders and * only`;
}

function globMatches(pattern: string, value: string): boolean {
  const source = pattern
    .split('*')
    .map((piece) => piece.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${source}$`).test(value);
}

/** Whether a hook with `matcher` watches a call of `tool` (from `folder`). */
export function matchesTool(matcher: string | null, tool: { readonly name: string; readonly folder: string }): boolean {
  if (matcher === null) return true;
  return matcher
    .split('|')
    .map((part) => part.trim())
    .some((part) => globMatches(part, tool.name) || globMatches(part, tool.folder));
}
