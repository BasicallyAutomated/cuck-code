/**
 * Skills (A5.1): the three-level library a code session reads (./repo.ts), and the endpoints that write it.
 *
 *  - `listSkills` answers what this person sees in the project: its project skills, the organisation's (only for a
 *    project of the CURRENT organisation), their own; never another organisation's (row-level security, and the
 *    query names the organisation besides);
 *  - writes follow ./rights.ts: project → manages the project, org → `org.manage`, personal → its owner;
 *  - `skillSourceFor` is the runtime's `SkillSource` for a session: the same rows, read in the person's own tenant
 *    transaction, so `/name` and `use_skill` can only ever load what the list shows.
 *
 * `SkillRules` holds the decisions as a port: the proof plants a broken one (a mutant) for each and shows it caught.
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { CodeSkill, CodeSkillList, SaveCodeSkillRequest, SkillLevel } from '../../../src/api/contract/index.ts';
import { parseSkillMd, resolveSkills, type LibrarySkill, type SkillSource } from '@cuckcode/agent-runtime/skills';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { forbidden, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { skillsDb, type SkillRow, type SkillsDb } from './repo.ts';
import { EXTENSION_RIGHTS, type ExtensionRights, type RightsPort } from './rights.ts';

export interface SkillRules {
  readonly rights: RightsPort;
  /** Whether these rights may write a skill at `level`. */
  mayWrite(rights: ExtensionRights, level: SkillLevel): boolean;
  /** The rows a person sees in a project (the organisation part names the project's organisation). */
  rows(db: SkillsDb, principal: Principal, rights: ExtensionRights): Promise<readonly SkillRow[]>;
}

export const SKILL_RULES: SkillRules = {
  rights: EXTENSION_RIGHTS,
  mayWrite: (rights, level) => (level === 'project' ? rights.manageProject : level === 'org' ? rights.manageOrg : true),
  rows: (db, principal, rights) =>
    db
      .selectFrom('code_skills')
      .selectAll()
      .where((eb) =>
        eb.or([
          eb.and([eb('level', '=', 'project'), eb('project_id', '=', rights.project.id)]),
          ...(rights.orgId === null ? [] : [eb.and([eb('level', '=', 'org'), eb('org_id', '=', rights.orgId)])]),
          eb.and([eb('level', '=', 'personal'), eb('owner_id', '=', principal.userId)]),
        ]),
      )
      .orderBy('name')
      .execute(),
};

export const skillView = (row: SkillRow): CodeSkill => ({
  id: row.id,
  level: row.level,
  name: row.name,
  description: row.description,
  body: row.body,
  argumentHint: row.argument_hint,
  allowedTools: [...row.allowed_tools],
  disableModelInvocation: row.disable_model_invocation,
  userInvocable: row.user_invocable,
  version: row.version,
  source: row.source,
  updatedAt: row.updated_at.toISOString(),
});

const librarySkill = (row: SkillRow): LibrarySkill => ({ ...skillView(row), allowedTools: [...row.allowed_tools] });

export async function listSkills(
  base: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  rules: SkillRules = SKILL_RULES,
): Promise<CodeSkillList> {
  const rights = await rules.rights.of(base, services, principal, projectId);
  const rows = await rules.rows(skillsDb(base), principal, rights);
  const resolved = resolveSkills(rows.map(librarySkill));
  return {
    skills: rows.map(skillView),
    shadowed: resolved.shadowed.map(({ skill, by }) => ({ id: skill.id, by })),
    canWrite: {
      project: rules.mayWrite(rights, 'project'),
      org: rules.mayWrite(rights, 'org'),
      personal: rules.mayWrite(rights, 'personal'),
    },
  };
}

function ownerOf(level: SkillLevel, rights: ExtensionRights, principal: Principal) {
  if (level === 'project') return { project_id: rights.project.id, org_id: null, owner_id: null };
  if (level === 'org') {
    if (rights.orgId === null) throw validation('An organisation skill needs a project of your current organisation.');
    return { project_id: null, org_id: rights.orgId, owner_id: null };
  }
  return { project_id: null, org_id: null, owner_id: principal.userId };
}

/** Saves a skill at its level: a new one, or the next version of the same name there. */
export async function saveSkill(
  base: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  request: SaveCodeSkillRequest,
  source: 'manual' | 'import' = 'manual',
  rules: SkillRules = SKILL_RULES,
): Promise<CodeSkill> {
  const rights = await rules.rights.of(base, services, principal, projectId);
  if (!rules.mayWrite(rights, request.level))
    throw forbidden(
      request.level === 'org'
        ? "Missing the 'org.manage' permission."
        : 'Only someone who manages the project writes its skills.',
    );
  if (request.disableModelInvocation === true && request.userInvocable === false)
    throw validation('A skill nobody may run: keep it in the menu, or let the agent load it.');
  const db = skillsDb(base);
  const owner = ownerOf(request.level, rights, principal);
  const now = services.now();
  const fields = {
    description: request.description.trim(),
    body: request.body.trim(),
    argument_hint: request.argumentHint ?? null,
    allowed_tools: JSON.stringify(request.allowedTools ?? []),
    disable_model_invocation: request.disableModelInvocation ?? false,
    user_invocable: request.userInvocable ?? true,
    source,
    updated_by: principal.userId,
    updated_at: now,
  };
  const held = await db
    .selectFrom('code_skills')
    .select(['id', 'version'])
    .where('level', '=', request.level)
    .where('name', '=', request.name)
    .where((eb) =>
      owner.project_id !== null
        ? eb('project_id', '=', owner.project_id)
        : owner.org_id !== null
          ? eb('org_id', '=', owner.org_id)
          : eb('owner_id', '=', principal.userId),
    )
    .executeTakeFirst();
  const row =
    held === undefined
      ? await db
          .insertInto('code_skills')
          .values({
            id: randomUUID(),
            level: request.level,
            name: request.name,
            ...owner,
            ...fields,
            created_by: principal.userId,
            created_at: now,
          })
          .returningAll()
          .executeTakeFirstOrThrow()
      : await db
          .updateTable('code_skills')
          .set({ ...fields, version: held.version + 1 })
          .where('id', '=', held.id)
          .returningAll()
          .executeTakeFirstOrThrow();
  return skillView(row);
}

/** A `SKILL.md` saved at a level (its name from the file; problems answered as `validation`). */
export async function importSkill(
  base: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  level: SkillLevel,
  skillMd: string,
  rules: SkillRules = SKILL_RULES,
): Promise<CodeSkill> {
  const parsed = parseSkillMd(skillMd);
  if (!parsed.ok) throw validation(`This SKILL.md cannot be used: ${parsed.problems.join('; ')}.`);
  const { skill } = parsed;
  return saveSkill(
    base,
    services,
    principal,
    projectId,
    {
      level,
      name: skill.name,
      description: skill.description,
      body: skill.body,
      argumentHint: skill.argumentHint,
      allowedTools: skill.allowedTools,
      disableModelInvocation: skill.disableModelInvocation,
      userInvocable: skill.userInvocable,
    },
    'import',
    rules,
  );
}

export async function deleteSkill(
  base: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  skillId: string,
  rules: SkillRules = SKILL_RULES,
): Promise<{ readonly id: string; readonly deleted: true }> {
  const rights = await rules.rights.of(base, services, principal, projectId);
  const row = (await rules.rows(skillsDb(base), principal, rights)).find((candidate) => candidate.id === skillId);
  if (row === undefined) throw notFound('The skill');
  if (!rules.mayWrite(rights, row.level)) throw forbidden('You cannot remove this skill.');
  await skillsDb(base).deleteFrom('code_skills').where('id', '=', skillId).execute();
  return { id: skillId, deleted: true };
}

/** The runtime's `SkillSource` for `principal`'s sessions: read in their own tenant transaction, each time. */
export function skillSourceFor(
  services: AppServices,
  principal: Principal,
  rules: SkillRules = SKILL_RULES,
): SkillSource {
  return {
    skillsFor: (session) =>
      withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, async (db) => {
        const rights = await rules.rights.of(db, services, principal, session.projectId);
        return (await rules.rows(skillsDb(db), principal, rights)).map(librarySkill);
      }),
  };
}
