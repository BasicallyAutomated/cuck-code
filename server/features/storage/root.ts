/**
 * The projects' storage root (A1.5): one configurable folder (PROJECTS_ROOT) that holds every project's files, and
 * the rule that nothing outside it is ever read or written. Since L.14 a project's folder is readable and stored with
 * the project (`<root>/<its name>`, `<root>/AutoHUB/<its name>`: ../project-folders/names.ts and folder.ts), and every
 * byte under the root is the one local person's. This file still spells the layout before L.14, by id, which a
 * project with no folder setting answers until the one-time move (../project-folders/move.ts) and which runs and
 * borrowed sandboxes still use for their own work folders:
 *
 *   <root>/server/<projectId>          a server-wide project
 *   <root>/org/<orgId>/<projectId>     an organisation's
 *   <root>/person/<personId>/<projectId> a person's
 *
 * Every path is decided by REAL path (symlinks resolved), never by its spelling: `..`, an absolute path and a symlink
 * that points out of the root (or out of the project) are all refused (`forbidden`). A path that does not exist yet
 * (a new file) is checked through its nearest existing parent, so a symlinked folder cannot smuggle a write out.
 *
 * Inside each project's folder, the standard layout (A1.21, `projectFolderLayout`): `repos/`, `notes/`, `artifacts/`,
 * `outputs/`, and in the project data folder its `plans/` and a `scratch/<session>/` per session. The folder is named
 * by ids, so a project keeps its path across renames, and every project that existed before the layout keeps it too.
 */
import { statSync } from 'node:fs';
import { mkdir, realpath } from 'node:fs/promises';
import { projectLayout, type ProjectLayout } from '@cuckcode/agent-runtime/tools';
import path from 'node:path';
import type { CodeProjectScope } from '../../../src/api/contract/index.ts';
import { forbidden } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';

export class StorageRootError extends Error {}

/** The layout inside every project folder, for the project data folder `dataFolder` (the brand's; PROJECT_FOLDER). */
export const projectFolderLayout = (dataFolder: string): ProjectLayout => projectLayout(dataFolder);

/** The project's place, as the storage layer needs it. */
export interface ProjectPlace {
  readonly id: string;
  readonly scope: CodeProjectScope;
  readonly orgId: string | null;
  readonly ownerId: string | null;
}

/** Whose limit a project's bytes count toward (null: a server-wide project, uncounted). */
export type StorageSubject = { readonly kind: 'org' | 'person'; readonly id: string } | null;

export function subjectOf(place: ProjectPlace): StorageSubject {
  if (place.scope === 'org' && place.orgId !== null) return { kind: 'org', id: place.orgId };
  if (place.scope === 'personal' && place.ownerId !== null) return { kind: 'person', id: place.ownerId };
  return null;
}

/**
 * Each configured root's real path, once resolved. Opening a project asks for the root on every request, often inside
 * a request's write transaction (after its first write): a `mkdir` + `realpath` there held the one SQLite writer
 * across a turn of the event loop every time (2026-11-25, found by `HUNT_IO_REPORT` over the server tests). After the
 * first answer it comes from here, checked with one synchronous `stat` (no event-loop turn): a root removed meanwhile
 * is made again the slow way.
 */
const resolvedRoots = new Map<string, string>();

/** The configured root, created when missing, as a real path (what every check compares against). */
export async function resolveRoot(configured: string): Promise<string> {
  const absolute = path.resolve(configured);
  const known = resolvedRoots.get(absolute);
  if (known !== undefined && isDirectory(known)) return known;
  try {
    await mkdir(absolute, { recursive: true, mode: 0o700 });
    const real = await realpath(absolute);
    resolvedRoots.set(absolute, real);
    return real;
  } catch (error) {
    throw new StorageRootError(`PROJECTS_ROOT is not usable: ${(error as Error).message}`, { cause: error });
  }
}

function isDirectory(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

const within = (parent: string, child: string) => child === parent || child.startsWith(parent + path.sep);

function idOrRefuse(value: string | null): string {
  if (value === null || !isUuid(value)) throw forbidden('Not a project path.');
  return value;
}

/**
 * The folder a subject's bytes live in (what usage is measured over): the whole root, since every project, build and
 * scratch folder under it is the one local person's (L.14: projects are no longer filed by organisation or person).
 */
export function subjectDir(root: string, subject: NonNullable<StorageSubject>): string {
  idOrRefuse(subject.id);
  return root;
}

/** The project's folder (spelling only: `ensureProjectDir` creates and checks it). Ids must be UUIDs. */
export function projectDir(root: string, place: ProjectPlace): string {
  const id = idOrRefuse(place.id);
  switch (place.scope) {
    case 'server':
      return path.join(root, 'server', id);
    case 'org':
      return path.join(root, 'org', idOrRefuse(place.orgId), id);
    case 'personal':
      return path.join(root, 'person', idOrRefuse(place.ownerId), id);
  }
}

/** The real path of `target`, or of its nearest existing ancestor joined with the rest (a file not written yet). */
async function realOrNearest(target: string): Promise<string> {
  const rest: string[] = [];
  let current = target;
  for (;;) {
    try {
      return path.join(await realpath(current), ...rest);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      rest.unshift(path.basename(current));
      current = parent;
    }
  }
}

/** Creates the project's folder under the root and answers its real path (refused if it would land outside). */
export async function ensureProjectDir(root: string, place: ProjectPlace): Promise<string> {
  const dir = projectDir(root, place);
  // Refuse before creating anything: a symlinked `org/<id>` pointing elsewhere must not get a folder made in it.
  if (!within(root, await realOrNearest(dir))) throw forbidden('That folder is outside the storage root.');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const real = await realpath(dir);
  if (!within(root, real)) throw forbidden('That folder is outside the storage root.');
  return real;
}

/**
 * Resolves `relative` inside the project's folder: the real path, refused (`forbidden`) when it is absolute, climbs
 * out, or reaches through a symlink anywhere outside the project folder.
 */
export async function resolveInProject(root: string, place: ProjectPlace, relative: string): Promise<string> {
  return resolveInFolder(root, projectDir(root, place), relative);
}

/** `resolveInProject` for a project whose folder is `folder` (its setting: ../project-folders/folder.ts). */
export async function resolveInFolder(root: string, folder: string, relative: string): Promise<string> {
  if (path.isAbsolute(relative) || relative.includes('\0')) throw forbidden('Paths are relative to the project.');
  const base = await realpath(folder).catch(() => {
    throw forbidden('The project has no folder.');
  });
  if (!within(root, base)) throw forbidden('That folder is outside the storage root.');
  const real = await realOrNearest(path.resolve(base, relative));
  if (!within(base, real)) throw forbidden('That path is outside the project.');
  return real;
}
