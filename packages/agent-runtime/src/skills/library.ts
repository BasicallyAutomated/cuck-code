/**
 * The skills library (A5.1; DESIGN § Additions 9 "Skills": a library of reusable procedures at hub, organisation and
 * personal level, shared by LLM Chat and the Code tab, permission-gated). A session sees the skills of three levels:
 *
 *  - `project`: the project's own (whoever may change the project writes them);
 *  - `org`: the organisation's (whoever manages the organisation writes them); a member of ANOTHER organisation never
 *    sees them, because the host's `SkillSource` answers from the session's own project and person only;
 *  - `personal`: the person's own, in every project they work on.
 *
 * Two levels may hold the same name. Like Claude Code (managed > personal > project), the organisation's wins, then
 * the person's, then the project's: a project cannot quietly replace a procedure its organisation set. The shadowed
 * ones are reported, never dropped silently.
 */
import type { SkillDefinition } from './format.ts';

export const SKILL_LEVELS = ['project', 'org', 'personal'] as const;
export type SkillLevel = (typeof SKILL_LEVELS)[number];

/** Higher wins a name clash. */
const PRECEDENCE: Readonly<Record<SkillLevel, number>> = { project: 0, personal: 1, org: 2 };

export interface LibrarySkill extends SkillDefinition {
  readonly id: string;
  readonly level: SkillLevel;
  readonly version: number;
}

export interface ResolvedSkills {
  /** One per name, the winning level's, sorted by name. */
  readonly skills: readonly LibrarySkill[];
  /** The ones a higher level replaced: `{ skill, by }`. */
  readonly shadowed: readonly { readonly skill: LibrarySkill; readonly by: SkillLevel }[];
}

/** Where a session's skills come from: the host answers for the session's own project and person, nothing wider. */
export interface SkillSource {
  skillsFor(
    session: { readonly id: string; readonly projectId: string },
    signal: AbortSignal,
  ): Promise<readonly LibrarySkill[]>;
}

export function resolveSkills(all: readonly LibrarySkill[]): ResolvedSkills {
  const winners = new Map<string, LibrarySkill>();
  const shadowed: { skill: LibrarySkill; by: SkillLevel }[] = [];
  for (const skill of all) {
    const held = winners.get(skill.name);
    if (held === undefined) {
      winners.set(skill.name, skill);
      continue;
    }
    if (PRECEDENCE[skill.level] > PRECEDENCE[held.level]) {
      winners.set(skill.name, skill);
      shadowed.push({ skill: held, by: skill.level });
    } else shadowed.push({ skill, by: held.level });
  }
  return {
    skills: [...winners.values()].sort((a, b) => a.name.localeCompare(b.name)),
    shadowed,
  };
}

/** The skills the model may choose by description (not those a person alone may run). */
export const modelSkills = (skills: readonly LibrarySkill[]): readonly LibrarySkill[] =>
  skills.filter((skill) => !skill.disableModelInvocation);

/** The skills a person may run as `/name`. */
export const menuSkills = (skills: readonly LibrarySkill[]): readonly LibrarySkill[] =>
  skills.filter((skill) => skill.userInvocable);
