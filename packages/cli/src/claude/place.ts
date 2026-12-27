/**
 * Where `<command> claude` is (cc/areas-link): the project and focus of a folder through the one link resolver
 * (../link.ts: an exact link, the nearest linked folder above, a worktree's main checkout), over this machine's links
 * and the server's, and the small writes around it: linking a folder (here and on the server) and the folder a
 * resumed session reopens in.
 */
import { realpath, stat } from 'node:fs/promises';
import { isInsideFolder, type FolderResolution } from '@cuckcode/agent-runtime/areas';
import { serverLinks, type Connection } from '../connect.ts';
import { resolveFolder } from '../link.ts';
import type { CliPaths } from '../paths.ts';
import { SessionStore } from '../sessions.ts';

/** The project and focus of `folder` on the connection's server, or null (no link answers). */
export async function placeOf(
  connection: Connection,
  paths: CliPaths,
  folder: string,
): Promise<FolderResolution | null> {
  const local = await new SessionStore(paths.sessions, folder).links(connection.server);
  return resolveFolder({ folder, local, remote: await serverLinks(connection) });
}

/** Links `folder` to `projectId`: on this machine (the sessions file) and on the server (best effort). */
export async function linkFolder(
  connection: Connection,
  paths: CliPaths,
  folder: string,
  projectId: string,
): Promise<void> {
  if (connection.mock) return;
  await new SessionStore(paths.sessions, folder).setProjectId(connection.server, projectId);
  await connection.client.api.putCodeFolderLink(projectId, { folder }).catch(() => undefined);
}

/**
 * The folder `<command> claude --resume` reopens a session in: where Claude Code ran it, when that folder still exists
 * and still resolves to the session's project (or is inside the project's folder), else the project's folder.
 */
export async function resumeFolder(
  connection: Connection,
  paths: CliPaths,
  found: { readonly projectId: string; readonly projectFolder: string; readonly cwd?: string | null },
): Promise<string> {
  const ran = found.cwd ?? null;
  if (ran === null) return found.projectFolder;
  const info = await stat(ran).catch(() => null);
  if (info?.isDirectory() !== true) return found.projectFolder;
  const folder = await realpath(ran).catch(() => ran);
  const project = await realpath(found.projectFolder).catch(() => found.projectFolder);
  if (isInsideFolder(folder, project)) return folder;
  const place = await placeOf(connection, paths, folder);
  return place?.projectId === found.projectId ? folder : found.projectFolder;
}
