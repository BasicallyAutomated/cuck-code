/**
 * Work outside any project (P.20, the app half): a session started with no project gets its own Scratch project, a
 * personal project whose folder is in the app's scratch area (`<projects root>/scratch/<project>`, ./folder.ts), so
 * every file it makes lands in a project folder (the folder gate and layout apply as in any project). Scratch
 * projects are listed under "Scratch". Promoting one makes it a real project: renamed, its folder moved to a
 * project's own readable folder (`<projects root>/<its new name>`, ./names.ts), its files, its git history and its
 * sessions kept (they are the same project).
 *
 * The routes run on the system handle and open their own short transactions: a session's start writes through its
 * own (SQLite has one connection; a session written inside the route's transaction would wait on itself).
 */
import { randomUUID } from 'node:crypto';
import { lstat, readdir, rename, rmdir } from 'node:fs/promises';
import path from 'node:path';
import type {
  CodeProject,
  PromoteScratchProjectRequest,
  ScratchCodeSession,
  ScratchProjectList,
  StartScratchCodeSessionRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { conflict } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { createProject, projectView, updateProject, visibleProjects } from '../code/projects-service.ts';
import { markClientHosted } from '../sessions/client-host.ts';
import { ownerOf, startSession } from '../sessions/service.ts';
import { codeSessionOf } from '../sessions/view.ts';
import { projectsRoot } from '../storage/module.ts';
import { ensureFolder, folderSettings, folderUnder, pickFolder, SCRATCH_AREA, setFolderSettings } from './folder.ts';
import { projectAnswering } from './move.ts';
import { foldersDb } from './repo.ts';

const tenantOf = (principal: Principal) => ({ userId: principal.userId, orgId: principal.org?.id ?? null });

/** A Scratch project's name: what the session is about, or when it started. */
function scratchName(services: AppServices, title: string | undefined): string {
  const when = services.now().toISOString().slice(0, 16).replace('T', ' ');
  const about = title?.trim() ?? '';
  return (about === '' ? `Scratch ${when}` : `Scratch · ${about}`).slice(0, 120);
}

/** Removes `dir` when it is an empty folder (the default folder a new project was given before it moved). */
async function removeIfEmpty(dir: string): Promise<void> {
  const stat = await lstat(dir).catch(() => null);
  if (!stat?.isDirectory()) return;
  if ((await readdir(dir)).length === 0) await rmdir(dir);
}

export async function startScratchSession(
  services: AppServices,
  principal: Principal,
  body: StartScratchCodeSessionRequest,
): Promise<ScratchCodeSession> {
  const project = await withTenant(services.db, tenantOf(principal), async (db) => {
    // The project lives in the scratch area from the start (createProject makes that folder, not a readable one).
    const id = randomUUID();
    const made = await createProject(
      db,
      services,
      principal,
      { name: scratchName(services, body.title), scope: 'personal', source: { kind: 'empty' } },
      { id, folder: `${SCRATCH_AREA}/${id}` },
    );
    await setFolderSettings(db, made.id, { scratch: true }, services.now());
    return made;
  });
  const session = await startSession(services, principal, project.id, {
    ...(body.title === undefined ? {} : { title: body.title }),
    mode: body.permissionMode ?? 'ask',
  });
  if (body.toolHost === 'client') await markClientHosted(services, ownerOf(principal), session.id);
  return { project, session: codeSessionOf(session, 0, body.toolHost) };
}

export async function listScratchProjects(services: AppServices, principal: Principal): Promise<ScratchProjectList> {
  return withTenant(services.db, tenantOf(principal), async (db) => {
    const ids = (
      await foldersDb(db)
        .selectFrom('project_folder_settings')
        .select('project_id')
        .where('scratch', '=', true)
        .execute()
    ).map((row) => row.project_id);
    if (ids.length === 0) return { projects: [] };
    const rows = await visibleProjects(projectsDb(db), principal)
      .where('p.id', 'in', ids)
      .orderBy('p.created_at', 'desc')
      .execute();
    return { projects: rows.map((row) => projectView(row as Parameters<typeof projectView>[0])) };
  });
}

export async function promoteScratchProject(
  services: AppServices,
  principal: Principal,
  projectId: string,
  body: PromoteScratchProjectRequest,
): Promise<CodeProject> {
  const root = await projectsRoot(services);
  const project = await withTenant(services.db, tenantOf(principal), (db) =>
    openForCode(db, services, principal, projectId, 'work'),
  );
  const settings = await withTenant(services.db, tenantOf(principal), (db) => folderSettings(db, project.id));
  if (!settings.scratch) throw conflict('That project is not a Scratch project.');
  if (await projectAnswering(services, project.id))
    throw conflict('A session of this project is answering: stop it first.');
  // The folder moves to the project's own readable place (L.14: `<root>/<its new name>`), whole (its files, its .git
  // and its sessions' checkpoints).
  const relative = await withTenant(services.db, tenantOf(principal), (db) =>
    pickFolder(db, root, body.name, { linked: false, self: project.id }),
  );
  const target = folderUnder(root, relative);
  await removeIfEmpty(target);
  if ((await lstat(target).catch(() => null)) !== null)
    throw conflict("The project's place already holds files; nothing was moved.");
  await ensureFolder(root, path.dirname(target));
  await rename(project.dir, target);
  return withTenant(services.db, tenantOf(principal), async (db) => {
    await setFolderSettings(db, project.id, { folder: relative, scratch: false }, services.now());
    return updateProject(db, services, principal, project.id, { name: body.name });
  });
}
