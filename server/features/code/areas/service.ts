/**
 * The rules of a project's areas (src/api/contract/areas.ts; docs/design/DESIGN.md § Shared memory › Areas):
 *
 *  - who: reading needs to see the project; every change needs the right to work on it (../workspace.ts);
 *  - detection: the first read of a project with no areas detects them once per process (./detect.ts), and "Detect
 *    again" adds new folders as suggestions without undoing what a person decided;
 *  - by hand: a person adds a folder that exists in the project (confirmed at once), confirms, ignores or renames;
 *  - promotion: "Make this area its own project" creates a project whose folder IS the area's folder (the parent's
 *    folder setting + the area's path, ../../project-folders: same checkout, same git history), marks the area
 *    promoted, and moves the area's notes (pins included) to the new project, re-based onto its folder
 *    (../../memory/areas.ts). The parent then treats that path as excluded: its sessions read none of it, and the
 *    focus picker offers the new project instead. The folder is also linked to the new project exactly
 *    (../../sessions/claude-links.ts), so `cuck` and Claude Code started inside it land there. Demoting moves the
 *    notes back, drops that link and clears the mark; the promoted project itself stays (deleting it keeps the
 *    folder: the parent's folder holds it, ../projects-delete.ts).
 */
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Kysely } from 'kysely';
import { normalizeAreaPath } from '@cuckcode/agent-runtime/areas';
import type {
  AddProjectAreaRequest,
  DemoteProjectAreaResult,
  ProjectArea,
  ProjectAreaKind,
  ProjectAreaList,
  PromoteProjectAreaRequest,
  PromoteProjectAreaResult,
  UpdateProjectAreaRequest,
} from '../../../../src/api/contract/index.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import type { CoreTables } from '../../../core/db/database.ts';
import { conflict, notFound, validation } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';
import { moduleRuns, modulesRun } from '../../../core/running-modules.ts';
import { engineFor } from '../../memory/engine-for.ts';
import { putFolderLink, removeFolderLink } from '../../sessions/claude-links.ts';
import { linksChanged } from '../../sessions/claude-transcripts.ts';
import { moveAreaMemories, returnAreaMemories } from '../../memory/areas.ts';
import { folderSettings } from '../../project-folders/folder.ts';
import { projectsDb } from '../projects-repo.ts';
import { createProject } from '../projects-service.ts';
import { openForCode } from '../workspace.ts';
import { recordSuggestions, suggestAreas } from './detect.ts';
import { areaRow, areaRowsOf, areaView } from './repo.ts';

/** Projects whose areas were detected by this process (the first read detects once; "Detect again" any time). */
const detected = new Set<string>();

const KIND_BY_PARENT: Readonly<Record<string, ProjectAreaKind>> = {
  apps: 'app',
  app: 'app',
  packages: 'package',
  libs: 'package',
  lib: 'package',
  crates: 'package',
  modules: 'package',
  plugins: 'plugin',
  extensions: 'plugin',
  addons: 'plugin',
  services: 'service',
};

/** The kind a folder's parents suggest (`plugins/x` → plugin), as detection names it. */
export function kindOfPath(areaPath: string): ProjectAreaKind {
  for (const segment of areaPath.split('/').slice(0, -1)) {
    const kind = KIND_BY_PARENT[segment.toLowerCase()];
    if (kind !== undefined) return kind;
  }
  return 'other';
}

async function canWork(db: Kysely<CoreTables>, services: AppServices, principal: Principal, projectId: string) {
  return openForCode(db, services, principal, projectId, 'work').then(
    () => true,
    () => false,
  );
}

async function listOf(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<ProjectAreaList> {
  return {
    projectId,
    areas: (await areaRowsOf(db, projectId)).map(areaView),
    canManage: await canWork(db, services, principal, projectId),
  };
}

/** Detects the project's areas now and records the new suggestions; answers how many were new. */
export async function detectProjectAreas(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<number> {
  const project = await openForCode(db, services, principal, projectId, 'read');
  detected.add(project.id);
  return recordSuggestions(db, project.id, await suggestAreas(project.dir), services.now());
}

export async function listAreas(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<ProjectAreaList> {
  const project = await openForCode(db, services, principal, projectId, 'read');
  if (!detected.has(project.id) && (await areaRowsOf(db, project.id)).length === 0) {
    await detectProjectAreas(db, services, principal, project.id);
  }
  return listOf(db, services, principal, project.id);
}

export async function detectAgain(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<ProjectAreaList> {
  await openForCode(db, services, principal, projectId, 'work');
  await detectProjectAreas(db, services, principal, projectId);
  return listOf(db, services, principal, projectId);
}

/** A folder of the project, in the stored form, that exists (a typo never becomes an area). */
async function existingFolder(dir: string, raw: string): Promise<string> {
  let clean: string | null;
  try {
    clean = normalizeAreaPath(raw);
  } catch {
    throw validation('An area is a folder relative to the project root.');
  }
  if (clean === null) throw validation('The project root is the whole project, not an area.');
  const info = await stat(path.join(dir, ...clean.split('/'))).catch(() => null);
  if (info?.isDirectory() !== true) throw validation('There is no such folder in this project.');
  return clean;
}

export async function addArea(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  request: AddProjectAreaRequest,
): Promise<ProjectArea> {
  const project = await openForCode(db, services, principal, projectId, 'work');
  const folder = await existingFolder(project.dir, request.path);
  const name = request.name ?? folder.slice(folder.lastIndexOf('/') + 1);
  const kind = request.kind ?? kindOfPath(folder);
  // A folder detection already listed is confirmed (and renamed) rather than added twice.
  const row = await projectsDb(db)
    .insertInto('code_project_areas')
    .values({
      project_id: project.id,
      path: folder,
      name,
      kind,
      status: 'confirmed',
      source: 'manual',
      promoted_project_id: null,
      created_at: services.now(),
    })
    .onConflict((c) =>
      c.columns(['project_id', 'path']).doUpdateSet({
        status: 'confirmed',
        ...(request.name === undefined ? {} : { name }),
        ...(request.kind === undefined ? {} : { kind }),
      }),
    )
    .returningAll()
    .executeTakeFirstOrThrow();
  return areaView(row);
}

export async function updateArea(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  areaId: string,
  request: UpdateProjectAreaRequest,
): Promise<ProjectArea> {
  const project = await openForCode(db, services, principal, projectId, 'work');
  const row = await areaRow(db, project.id, areaId);
  if (row === null) throw notFound('The area');
  if (request.status !== undefined && request.status !== 'confirmed' && row.promoted_project_id !== null) {
    throw conflict('This area is its own project now: move its notes back first.');
  }
  const updated = await projectsDb(db)
    .updateTable('code_project_areas')
    .set({
      ...(request.status === undefined ? {} : { status: request.status }),
      ...(request.name === undefined ? {} : { name: request.name }),
    })
    .where('id', '=', row.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  return areaView(updated);
}

/** The memory engine on `db` for the person's organisation, or null when this app keeps no notes. */
function memoryOf(db: Kysely<CoreTables>, services: AppServices, principal: Principal) {
  const orgId = principal.org?.id;
  return orgId === undefined || !modulesRun(services, ['memory'])
    ? null
    : engineFor(db, orgId, services, {}, null, principal.userId);
}

/**
 * The promoted area's folder as an exact folder link (server/features/sessions/claude-links.ts), so `cuck`, its
 * Claude Code hooks and registered transcripts started inside it resolve to the promoted project rather than to the
 * parent's nearer link. Only where the engines module keeps links; `drop` removes it again (demotion).
 */
async function linkAreaFolder(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  folder: string | null,
  link: { readonly put: string } | { readonly drop: string },
): Promise<void> {
  if (folder === null) return;
  if ('put' in link) await putFolderLink(db, principal.userId, link.put, folder, services.now());
  else await removeFolderLink(db, principal.userId, link.drop, folder);
  linksChanged(services, principal.userId);
}

/**
 * The area's real folder for `linkAreaFolder` (null where no links are kept), resolved BEFORE the caller writes: a
 * `realpath` after a write would hold the one SQLite writer across file IO (2026-11-25).
 */
async function areaLinkFolder(services: AppServices, parentDir: string, areaPath: string): Promise<string | null> {
  if (!modulesRun(services, ['engines'])) return null;
  const joined = path.join(parentDir, ...areaPath.split('/'));
  return realpath(joined).catch(() => joined);
}

export async function promoteArea(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  areaId: string,
  request: PromoteProjectAreaRequest,
): Promise<PromoteProjectAreaResult> {
  const parent = await openForCode(db, services, principal, projectId, 'work');
  const row = await areaRow(db, parent.id, areaId);
  if (row === null) throw notFound('The area');
  if (row.status !== 'confirmed') throw validation('Confirm the area before making it a project.');
  if (row.promoted_project_id !== null) throw conflict('This area is already its own project.');
  // The new project's folder is the parent's folder setting plus the area's path: linked in place, never copied.
  const settings = moduleRuns(services, 'project-folders') ? await folderSettings(db, parent.id) : null;
  const folder = settings?.scratch === false ? settings.folder : null;
  if (folder === null) {
    throw conflict('This project has no folder of its own yet, so an area cannot become a project in place.');
  }
  await existingFolder(parent.dir, row.path);
  const linkFolder = await areaLinkFolder(services, parent.dir, row.path);
  const parentRow = await projectsDb(db)
    .selectFrom('code_projects')
    .select(['scope', 'permission_mode'])
    .where('id', '=', parent.id)
    .executeTakeFirstOrThrow();
  const project = await createProject(
    db,
    services,
    principal,
    {
      name: request.name ?? row.name,
      scope: parentRow.scope,
      permissionMode: parentRow.permission_mode,
      source: { kind: 'empty' },
    },
    { folder: `${folder}/${row.path}` },
  );
  const area = await projectsDb(db)
    .updateTable('code_project_areas')
    .set({ promoted_project_id: project.id })
    .where('id', '=', row.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  await linkAreaFolder(db, services, principal, linkFolder, { put: project.id });
  const memory = await memoryOf(db, services, principal);
  const movedMemories =
    memory === null
      ? 0
      : await moveAreaMemories(memory, parent.id, row.path, project.id, {
          kind: 'person',
          personId: principal.userId,
        });
  return { area: areaView(area), project, movedMemories };
}

export async function demoteArea(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  areaId: string,
): Promise<DemoteProjectAreaResult> {
  const parent = await openForCode(db, services, principal, projectId, 'work');
  const row = await areaRow(db, parent.id, areaId);
  if (row === null) throw notFound('The area');
  const promoted = row.promoted_project_id;
  if (promoted === null) throw conflict('This area is not its own project.');
  // The notes come back only from a project the person still reaches.
  await openForCode(db, services, principal, promoted, 'work');
  const linkFolder = await areaLinkFolder(services, parent.dir, row.path);
  const memory = await memoryOf(db, services, principal);
  const movedMemories =
    memory === null
      ? 0
      : await returnAreaMemories(memory, parent.id, row.path, promoted, {
          kind: 'person',
          personId: principal.userId,
        });
  await linkAreaFolder(db, services, principal, linkFolder, { drop: promoted });
  const area = await projectsDb(db)
    .updateTable('code_project_areas')
    .set({ promoted_project_id: null })
    .where('id', '=', row.id)
    .returningAll()
    .executeTakeFirstOrThrow();
  return { area: areaView(area), movedMemories };
}
