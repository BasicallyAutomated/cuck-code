/**
 * The person's folders of projects (src/api/contract/code-home.ts › CodeProjectGroup; ./migrations/0001): create,
 * rename, delete, and which folder a project is in for them. Every read and write names the person (`user_id`), so
 * nobody reads or changes another person's folders, and a project is placed only when the person can see it (THE
 * scope predicate, ../code/projects-repo.ts). A folder lists only the projects the person can still see.
 *  - Names are trimmed, 1 to 80 characters, unique for the person without case (`codeProjectGroupNameKey`).
 *  - A project is in at most one folder: placing it moves it out of any other; `groupId: null` is the top level.
 *  - Deleting a folder deletes its placements with it (the projects are back at the top level), never a project.
 */
import type { Kysely, Selectable } from 'kysely';
import {
  CODE_PROJECT_GROUPS_MAX,
  codeProjectGroupNameKey,
  type CodeProjectGroup,
  type CodeProjectGroupList,
  type CreateCodeProjectGroupRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { visibleProjects } from '../code/projects-service.ts';
import { codeHomeDb, type CodeHomeDb, type CodeHomeTables } from './repo.ts';

type GroupRow = Selectable<CodeHomeTables['code_project_groups']>;

/** A timestamp column as the contract says it (the driver reads `timestamptz` back as a Date; an aggregate as text). */
export const iso = (value: Date | string): string => new Date(value).toISOString();

const byName = (a: CodeProjectGroup, b: CodeProjectGroup): number =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.id < b.id ? -1 : 1);

/** The ids among `ids` of projects the person can see. */
export async function visibleProjectIds(
  db: Kysely<CoreTables>,
  principal: Principal,
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  const wanted = [...new Set(ids)].filter(isUuid);
  if (wanted.length === 0) return new Set();
  const rows = await visibleProjects(projectsDb(db), principal).where('p.id', 'in', wanted).execute();
  return new Set(rows.map((row) => row.id));
}

function viewOf(row: GroupRow, projectIds: readonly string[]): CodeProjectGroup {
  return {
    id: row.id,
    name: row.name,
    projectIds,
    pinnedAt: row.pinned_at === null ? null : iso(row.pinned_at),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** Every folder of the person, by name, each with the projects in it they can see. */
export async function listGroups(db: Kysely<CoreTables>, principal: Principal): Promise<CodeProjectGroupList> {
  const h = codeHomeDb(db);
  const rows = await h.selectFrom('code_project_groups').selectAll().where('user_id', '=', principal.userId).execute();
  if (rows.length === 0) return { groups: [] };
  const items = await h
    .selectFrom('code_project_group_items')
    .select(['project_id', 'group_id'])
    .where('user_id', '=', principal.userId)
    .orderBy('added_at')
    .orderBy('project_id')
    .execute();
  const seen = await visibleProjectIds(
    db,
    principal,
    items.map((item) => item.project_id),
  );
  const inGroup = new Map<string, string[]>();
  for (const item of items) {
    if (!seen.has(item.project_id)) continue;
    inGroup.set(item.group_id, [...(inGroup.get(item.group_id) ?? []), item.project_id]);
  }
  return { groups: rows.map((row) => viewOf(row, inGroup.get(row.id) ?? [])).sort(byName) };
}

async function ownGroup(h: CodeHomeDb, principal: Principal, groupId: string): Promise<GroupRow> {
  if (!isUuid(groupId)) throw notFound('The folder');
  const row = await h
    .selectFrom('code_project_groups')
    .selectAll()
    .where('id', '=', groupId)
    .where('user_id', '=', principal.userId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The folder');
  return row;
}

/** Refuses a name another folder of the person already has (without case). */
async function checkNameFree(h: CodeHomeDb, principal: Principal, name: string, except: string | null): Promise<void> {
  const taken = await h
    .selectFrom('code_project_groups')
    .select('id')
    .where('user_id', '=', principal.userId)
    .where('name_key', '=', codeProjectGroupNameKey(name))
    .executeTakeFirst();
  if (taken !== undefined && taken.id !== except) throw conflict('You already have a folder with that name.');
}

/** Moves the projects (each one the person can see, else `not_found`) into `groupId`, or to the top level. */
async function place(
  db: Kysely<CoreTables>,
  principal: Principal,
  projectIds: readonly string[],
  groupId: string | null,
): Promise<void> {
  const wanted = [...new Set(projectIds)];
  if (wanted.length === 0) return;
  const seen = await visibleProjectIds(db, principal, wanted);
  if (wanted.some((id) => !seen.has(id))) throw notFound('The project');
  const h = codeHomeDb(db);
  await h
    .deleteFrom('code_project_group_items')
    .where('user_id', '=', principal.userId)
    .where('project_id', 'in', wanted)
    .execute();
  if (groupId === null) return;
  await h
    .insertInto('code_project_group_items')
    .values(wanted.map((projectId) => ({ user_id: principal.userId, project_id: projectId, group_id: groupId })))
    .execute();
}

export async function createGroup(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  body: CreateCodeProjectGroupRequest,
): Promise<CodeProjectGroup> {
  const name = body.name.trim();
  const id = await transaction(db, async (trx) => {
    const h = codeHomeDb(trx);
    const owned = await h
      .selectFrom('code_project_groups')
      .select((eb) => eb.fn.countAll<number | bigint>().as('n'))
      .where('user_id', '=', principal.userId)
      .executeTakeFirstOrThrow();
    if (Number(owned.n) >= CODE_PROJECT_GROUPS_MAX) {
      throw validation(`You can have at most ${String(CODE_PROJECT_GROUPS_MAX)} folders.`);
    }
    await checkNameFree(h, principal, name, null);
    const now = services.now();
    const row = await h
      .insertInto('code_project_groups')
      .values({
        user_id: principal.userId,
        org_id: principal.org?.id ?? null,
        name,
        name_key: codeProjectGroupNameKey(name),
        pinned_at: null,
        created_at: now,
        updated_at: now,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await place(trx, principal, body.projectIds ?? [], row.id);
    return row.id;
  });
  return groupOf(db, principal, id);
}

/** One folder as listed (with its visible projects). */
export async function groupOf(
  db: Kysely<CoreTables>,
  principal: Principal,
  groupId: string,
): Promise<CodeProjectGroup> {
  const found = (await listGroups(db, principal)).groups.find((group) => group.id === groupId);
  if (found === undefined) throw notFound('The folder');
  return found;
}

export async function renameGroup(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  groupId: string,
  name: string,
): Promise<CodeProjectGroup> {
  const trimmed = name.trim();
  await transaction(db, async (trx) => {
    const h = codeHomeDb(trx);
    const row = await ownGroup(h, principal, groupId);
    await checkNameFree(h, principal, trimmed, row.id);
    await h
      .updateTable('code_project_groups')
      .set({ name: trimmed, name_key: codeProjectGroupNameKey(trimmed), updated_at: services.now() })
      .where('id', '=', row.id)
      .execute();
  });
  return groupOf(db, principal, groupId);
}

/** Deletes the folder; its projects are back at the top level (their placements go with it). */
export async function deleteGroup(
  db: Kysely<CoreTables>,
  principal: Principal,
  groupId: string,
): Promise<CodeProjectGroupList> {
  await transaction(db, async (trx) => {
    const h = codeHomeDb(trx);
    const row = await ownGroup(h, principal, groupId);
    await h.deleteFrom('code_project_groups').where('id', '=', row.id).execute();
  });
  return listGroups(db, principal);
}

/** Puts the project in the folder (out of any other), or at the top level. */
export async function placeProject(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  groupId: string | null,
): Promise<CodeProjectGroupList> {
  await transaction(db, async (trx) => {
    const h = codeHomeDb(trx);
    if (groupId !== null) {
      const row = await ownGroup(h, principal, groupId);
      await h.updateTable('code_project_groups').set({ updated_at: services.now() }).where('id', '=', row.id).execute();
    }
    await place(trx, principal, [projectId], groupId);
  });
  return listGroups(db, principal);
}

/** Pins (keeping an existing pin's time) or unpins one of the person's folders; answers its pin. */
export async function setGroupPin(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  groupId: string,
  pinned: boolean,
): Promise<string | null> {
  return transaction(db, async (trx) => {
    const h = codeHomeDb(trx);
    const row = await ownGroup(h, principal, groupId);
    const pinnedAt = pinned ? (row.pinned_at ?? services.now()) : null;
    await h.updateTable('code_project_groups').set({ pinned_at: pinnedAt }).where('id', '=', row.id).execute();
    return pinnedAt === null ? null : iso(pinnedAt);
  });
}
