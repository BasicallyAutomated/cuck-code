/**
 * Running a skill (A5.1), two ways, as in Claude Code:
 *
 *  - BY NAME: a person's prompt `/release-notes 2.4` loads `release-notes` with `2.4` as its arguments
 *    (`expandSlash`); a `/word` that names no skill is left as the person typed it (the client's own commands, such as
 *    `/model`, never reach the runtime);
 *  - BY DESCRIPTION: the starting context lists each skill the model may choose, by name and description only
 *    (`skillListing`), and `use_skill` (./tool.ts) loads one's instructions when the model decides it fits.
 *
 * A skill's instructions were written by a person allowed to write at its level, so they reach the model as
 * instructions, labelled with their name and level (never inside the untrusted envelope, never mixed with tool output).
 */
import { BUILTIN_LEVEL, standingBuiltins, type BuiltinSkill, type RenderableSkill } from './builtin.ts';
import type { LibrarySkill } from './library.ts';
import { menuSkills, modelSkills } from './library.ts';

export interface SlashCall {
  readonly name: string;
  /** What followed the name (trimmed; '' when nothing). */
  readonly args: string;
}

/** `/name rest` at the very start of a prompt; null for anything else. */
export function parseSlash(input: string): SlashCall | null {
  const match = /^\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\s+([\s\S]*))?$/.exec(input.trim());
  if (match === null) return null;
  return { name: match[1] ?? '', args: (match[2] ?? '').trim() };
}

/** The instructions with `$ARGUMENTS` and `$1`…`$9` filled (arguments are appended when the body names none). */
export function renderSkill(skill: RenderableSkill, args: string): string {
  const words = args === '' ? [] : args.split(/\s+/);
  const named = /\$ARGUMENTS|\$[1-9]/.test(skill.body);
  const body = skill.body
    .replace(/\$ARGUMENTS/g, args)
    .replace(/\$([1-9])/g, (_all, digit: string) => words[Number(digit) - 1] ?? '');
  const tail = !named && args !== '' ? `\n\nARGUMENTS: ${args}` : '';
  return `<skill name="${skill.name}" level="${skill.level}" version="${String(skill.version)}">\n${body}${tail}\n</skill>`;
}

export interface Expanded {
  readonly skill: LibrarySkill;
  /** The text to add to the turn's opening message, after the person's own words. */
  readonly text: string;
}

/** The skill a prompt invokes by `/name`, rendered; null when it invokes none (the prompt then runs as typed). */
export function expandSlash(input: string, skills: readonly LibrarySkill[]): Expanded | null {
  const call = parseSlash(input);
  if (call === null) return null;
  const skill = menuSkills(skills).find((candidate) => candidate.name === call.name);
  if (skill === undefined) return null;
  return {
    skill,
    text: `The person ran the skill /${skill.name}. Follow its instructions for this request.\n${renderSkill(skill, call.args)}`,
  };
}

/**
 * The starting-context section that lets the model choose a skill by its description; '' when there is none. The
 * built-in skills (./builtin.ts) no library skill replaces come last, their description being their pointer.
 */
export function skillListing(skills: readonly LibrarySkill[], builtins: readonly BuiltinSkill[] = []): string {
  const offered: readonly { readonly name: string; readonly level: string; readonly description: string }[] = [
    ...modelSkills(skills),
    ...standingBuiltins(builtins, skills)
      .filter((skill) => !skill.disableModelInvocation)
      .map((skill) => ({ ...skill, level: BUILTIN_LEVEL })),
  ];
  if (offered.length === 0) return '';
  const lines = offered.map((skill) => `- ${skill.name} (${skill.level}): ${skill.description.replace(/\s+/g, ' ')}`);
  return [
    'Skills you can load. When a request matches one, call use_skill with its name BEFORE you start, then follow it:',
    ...lines,
  ].join('\n');
}
