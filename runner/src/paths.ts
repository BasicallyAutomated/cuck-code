/**
 * A sandbox's ONE project folder (A1.9). The source of the bind mount is resolved here, by the runner, never taken
 * from a caller, because the engine resolves a bind source on the host and follows symlinks (A0.1: `--mount
 * src=<project>/escape-link` mounted the link's target and read a host secret).
 *
 *   <root>/server/<projectId>               a server-wide project
 *   <root>/org/<orgId>/<projectId>          an organisation's
 *   <root>/person/<personId>/<projectId>    a person's (scope `personal`)
 *
 * which is the server's storage layout (server/features/storage/root.ts: the hub creates the folder, the runner
 * mounts it). Each id is a canonical UUID (./strict.ts), so no `..`, `/` or case games.
 *
 * The folder must already exist (the server's storage layer creates it; A0.1: `-v` creates a missing source as a
 * root-owned folder, which is why the template uses `Mounts`, and why a missing folder is refused here first),
 * its realpath must be a STRICT descendant of the root's realpath (a symlinked project, owner or scope folder is
 * refused), it must be a directory, and it must be owned by the sandbox uid (so a write inside lands as that uid,
 * and a folder someone else owns is never handed to a sandbox).
 */
import { lstat, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { RequestError } from './strict.ts';
import type { ProjectRef } from './vocabulary.ts';

/** The configured root, resolved once at start (it may itself be a symlink: only what is under it must not be). */
export async function resolveRoot(root: string): Promise<string> {
  if (!path.isAbsolute(root)) throw new Error(`projectRoot must be absolute: ${root}`);
  const real = await realpath(root);
  if (!(await stat(real)).isDirectory()) throw new Error(`projectRoot is not a directory: ${root}`);
  return real;
}

/** The folder segments below the root for `project` (the storage layout above). */
export function projectSegments(project: ProjectRef): readonly string[] {
  switch (project.scope) {
    case 'server':
      return ['server', project.projectId];
    case 'org':
      return ['org', project.ownerId, project.projectId];
    case 'personal':
      return ['person', project.ownerId, project.projectId];
  }
}

/** The project's folder, checked; throws RequestError('refused' | 'not_found') otherwise. */
export async function resolveProjectDir(realRoot: string, project: ProjectRef, sandboxUid: number): Promise<string> {
  const segments = projectSegments(project);
  const candidate = path.join(realRoot, ...segments);
  // Every segment below the root must be a real directory, not a symlink: refuse before resolving anything.
  let walk = realRoot;
  for (const segment of segments) {
    walk = path.join(walk, segment);
    let info;
    try {
      info = await lstat(walk);
    } catch {
      throw new RequestError('not_found', 'The project folder does not exist.');
    }
    if (info.isSymbolicLink()) throw new RequestError('refused', 'The project folder is a symlink.');
    if (!info.isDirectory()) throw new RequestError('refused', 'The project folder is not a directory.');
  }
  const real = await realpath(candidate);
  if (real !== candidate || !isStrictDescendant(realRoot, real)) {
    throw new RequestError('refused', 'The project folder resolves outside the project root.');
  }
  const info = await stat(real);
  if (info.uid !== sandboxUid)
    throw new RequestError('refused', 'The project folder is not owned by the sandbox user.');
  return real;
}

export function isStrictDescendant(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}
