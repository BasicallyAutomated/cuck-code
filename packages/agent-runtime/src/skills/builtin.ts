/**
 * Built-in skills: procedures the runtime ships beside the tools they are for, in the same Agent Skills format
 * (./format.ts). A tool folder brings its own (`ToolSet.builtinSkills`): the procedure for its tools is offered
 * exactly when the tools are, and a folder without them changes nothing. The first is `parent-by-request`
 * (../subagents/parent-protocol.ts), brought by the `agents` folder when the host lets a parent name a worker model.
 *
 * A built-in skill reaches the model three ways:
 *
 *  - its POINTER, one line in the starting context's skill listing (always, while it is offered): when to load it;
 *  - `use_skill` loads its instructions, as for a library skill;
 *  - its TRIGGER, a plain request that invokes it without `/name` ("have qwen do it"): the turn's opening message then
 *    carries its instructions, as a `/name` would. Only a person's own prompt is read (never a subagent's task: a
 *    worker is briefed, it does not take requests), and a prompt that merely mentions a model never matches.
 *
 * A library skill of the same name (the project's, the organisation's or the person's) replaces the built-in one,
 * everywhere: a person may tailor the procedure, never silently lose it (the replacement is what is listed and run).
 */
import type { SkillDefinition } from './format.ts';
import type { LibrarySkill } from './library.ts';

/** The level a built-in skill is listed and rendered at (never stored: the library's levels are its own). */
export const BUILTIN_LEVEL = 'built-in';

export interface BuiltinSkill extends SkillDefinition {
  readonly version: number;
  /**
   * The plain request that invokes it, read from a person's prompt: the text its `$ARGUMENTS` get (what the person
   * named), or null when the prompt does not ask for it. Absent: only the model's choice (`use_skill`) loads it.
   */
  readonly trigger?: (prompt: string) => string | null;
  /**
   * For a person's own session only: a subagent's session neither lists it nor loads it. A procedure for the one who
   * takes requests (directing a worker) must not reach a worker whose brief quotes the person's words.
   */
  readonly rootOnly?: boolean;
}

/** The built-in skills a session is offered: all of them for a person's own session, none `rootOnly` for a subagent. */
export const builtinsFor = (
  session: { readonly subagent: unknown },
  builtins: readonly BuiltinSkill[],
): readonly BuiltinSkill[] =>
  session.subagent === null ? builtins : builtins.filter((skill) => skill.rootOnly !== true);

/** What the listing, `use_skill` and a trigger render: a library skill, or a built-in one at `BUILTIN_LEVEL`. */
export interface RenderableSkill {
  readonly name: string;
  readonly body: string;
  readonly level: string;
  readonly version: number;
  readonly description: string;
  readonly allowedTools: readonly string[];
  readonly disableModelInvocation: boolean;
}

export const asRenderable = (skill: BuiltinSkill): RenderableSkill => ({
  name: skill.name,
  body: skill.body,
  level: BUILTIN_LEVEL,
  version: skill.version,
  description: skill.description,
  allowedTools: skill.allowedTools,
  disableModelInvocation: skill.disableModelInvocation,
});

/** The built-in skills no library skill replaces (a library skill of the same name wins). */
export function standingBuiltins(
  builtins: readonly BuiltinSkill[],
  library: readonly LibrarySkill[],
): readonly BuiltinSkill[] {
  const taken = new Set(library.map((skill) => skill.name));
  return builtins.filter((skill) => !taken.has(skill.name));
}

/** The skills the model may load by name: the library's, then the built-in ones it does not replace. */
export function loadableSkills(
  library: readonly LibrarySkill[],
  builtins: readonly BuiltinSkill[],
): readonly RenderableSkill[] {
  return [...library, ...standingBuiltins(builtins, library).map(asRenderable)];
}
