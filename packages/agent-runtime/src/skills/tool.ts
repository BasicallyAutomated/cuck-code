/**
 * `use_skill` (A5.1): loads one skill's instructions when the model decides, from the listing's descriptions, that a
 * request matches it. It reads only what the host's `SkillSource` answers for THIS session (its project, its person,
 * their organisation), so another organisation's skill is not there to load: asking for one answers `gap`, never a
 * hint that it exists. A skill marked `disable-model-invocation` is a person's command only and is refused here.
 *
 * Pass the set in `extraToolSets` and `skillSection` as one of the runtime's `sections`. The built-in skills a tool
 * folder brings (./builtin.ts) are loaded and listed beside the library's; with no library (`source` null), they alone.
 * A subagent's session is offered none marked `rootOnly`.
 */
import type { ContextSection } from '../loop/context.ts';
import { f, object } from '../tools/shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../tools/types.ts';
import type { AgentSession } from '../types.ts';
import { builtinsFor, loadableSkills, type BuiltinSkill } from './builtin.ts';
import { renderSkill, skillListing } from './invoke.ts';
import { resolveSkills, type LibrarySkill, type SkillSource } from './library.ts';

export const SKILLS_FOLDER = 'skills';

const input = object({
  name: f.string('The skill to load, exactly as the listing names it.', { min: 1, max: 64 }),
  arguments: f
    .string('What the skill should work on (its $ARGUMENTS), when the request gives any.', { max: 2000 })
    .optional(),
});

/** The library's winners for a session; none without a library (a failed read lists none, it never fails the turn). */
async function librarySkills(
  source: SkillSource | null,
  session: AgentSession,
  signal: AbortSignal,
): Promise<readonly LibrarySkill[]> {
  if (source === null) return [];
  return resolveSkills(await source.skillsFor(session, signal)).skills;
}

export function createSkillToolSet(source: SkillSource | null, builtins: readonly BuiltinSkill[] = []): ToolSet {
  return defineToolSet(SKILLS_FOLDER, () => [
    defineTool({
      name: 'use_skill',
      description:
        "Loads a skill's instructions: a reusable procedure a person saved for this project, their organisation or " +
        'themselves, or one built in. The starting context lists the skills you may load, by name and description; load one when the ' +
        'request matches it, then follow what it says. It changes nothing by itself and grants no permission: every tool ' +
        'the skill asks for is still gated as usual.',
      input: input.schema,
      inputJsonSchema: input.json,
      readOnly: true,
      effect: 'edit',
      tier: 1,
      target: (value) => value.name,
      async execute(context, value): Promise<AgentToolResult<unknown>> {
        const skills = loadableSkills(
          await librarySkills(source, context.session, context.signal),
          builtinsFor(context.session, builtins),
        );
        const skill = skills.find((candidate) => candidate.name === value.name);
        if (skill === undefined)
          return { ok: false, reason: 'gap', message: `no skill named ${value.name} is available in this session` };
        if (skill.disableModelInvocation)
          return {
            ok: false,
            reason: 'refused',
            message: `${skill.name} runs only when a person types /${skill.name}`,
          };
        return {
          ok: true,
          value: {
            skill: skill.name,
            level: skill.level,
            version: skill.version,
            allowedTools: skill.allowedTools,
            instructions: renderSkill(skill, value.arguments ?? ''),
          },
        };
      },
    }),
  ]);
}

/** The starting context's skill listing (one `instructions` section), or none. */
export function skillSection(
  source: SkillSource | null,
  builtins: readonly BuiltinSkill[] = [],
): (session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]> {
  return async (session, signal) => {
    const skills = await librarySkills(source, session, signal).catch(() => []);
    const text = skillListing(skills, builtinsFor(session, builtins));
    return text === '' ? [] : [{ kind: 'instructions', label: 'Skills', text }];
  };
}

/** `sections` with the skill listing after them. */
export function withSkillSection(
  sections: ((session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>) | undefined,
  source: SkillSource | null,
  builtins: readonly BuiltinSkill[] = [],
): (session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]> {
  const listing = skillSection(source, builtins);
  return async (session, signal) => [
    ...((await sections?.(session, signal)) ?? []),
    ...(await listing(session, signal)),
  ];
}
