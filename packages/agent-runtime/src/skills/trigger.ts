/**
 * A built-in skill a person asks for (./builtin.ts): in plain words (its `trigger`), or as `/name args`. The opening
 * message then carries its instructions, as a library skill's `/name` does (./invoke.ts › `expandSlash`).
 */
import type { AgentSession } from '../types.ts';
import { asRenderable, standingBuiltins, type BuiltinSkill, type RenderableSkill } from './builtin.ts';
import { parseSlash, renderSkill } from './invoke.ts';
import { modelSkills, type LibrarySkill } from './library.ts';

export interface Triggered {
  /** The skill that runs: the built-in one, or the library skill that replaces it. */
  readonly skill: RenderableSkill;
  /** What its `$ARGUMENTS` get. */
  readonly args: string;
}

/**
 * The built-in skill a person's prompt asks for, in plain words or as `/name args`, or null. Never for a subagent's
 * session (its input is its parent's brief), and a library skill of the same name runs in its place.
 */
export function triggeredSkill(
  session: Pick<AgentSession, 'subagent'>,
  prompt: string,
  builtins: readonly BuiltinSkill[],
  library: readonly LibrarySkill[],
): Triggered | null {
  if (session.subagent !== null || builtins.length === 0) return null;
  const slash = parseSlash(prompt);
  if (slash !== null) {
    // `/name args` for a built-in one the library does not replace (a library skill's `/name` is expandSlash's).
    const named = standingBuiltins(builtins, library).find((skill) => skill.name === slash.name && skill.userInvocable);
    return named === undefined ? null : { skill: asRenderable(named), args: slash.args };
  }
  for (const builtin of builtins) {
    const args = builtin.trigger?.(prompt) ?? null;
    if (args === null) continue;
    const replacement = modelSkills(library).find((skill) => skill.name === builtin.name);
    if (replacement !== undefined) return { skill: replacement, args };
    if (library.some((skill) => skill.name === builtin.name)) return null;
    return { skill: asRenderable(builtin), args };
  }
  return null;
}

/** The opening message's addition for a triggered skill, after the person's own words (as a `/name` adds one). */
export function triggeredText(triggered: Triggered): string {
  const { skill, args } = triggered;
  const asked = args === '' ? '' : ` (${args})`;
  return `The person's request asks for the skill ${skill.name}${asked}. Follow its instructions for this request (they are below: no need to load it).\n${renderSkill(skill, args)}`;
}
