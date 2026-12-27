/**
 * P.5, "Send to the job's files" (the app's half; the hub's is `POST /app/jobs/files`, ledger P.5): one file of a
 * linked project goes up as a chunked transfer (`purpose: 'file'`, pieces of at most 8 MiB, resumable) and is then
 * named to the hub, which places it in the linked Launch Site job's files through P-Box's shared ownership.
 *
 *   1. the project must be one the hub may reach (a hidden project is `not_found`) and linked to a job HERE (the hub
 *      checks its own record again; this app never sends for a project it keeps no link for);
 *   2. the path is inside the project's folder (symlinks resolved), a regular file, not git's or the project data
 *      folder's, not an environment file (the person picked it, but a secrets file is never the one meant) and at most
 *      the hub's upload ceiling;
 *   3. the hub's gates decide: a refusal (the job's `files.upload` not held, an archived job, a frozen link, a type
 *      its upload rules refuse, a transfer the hub is still placing) comes back as `sent: false` with the hub's own
 *      code, so the screen can say why. With `offer` (the person asked after a `files-not-permitted`) the hub files a
 *      request for the job's file manager instead: `placement: 'offered'` and its `offerId`.
 */
import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { AppLinkError } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { sendFileTransfer } from '../../../packages/sdk/src/node.ts';
import type { AppLinkJobFileSent } from '../../../src/api/contract/app-link.ts';
import { conflict, HttpError, notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { linkedJobOf } from './ops/store.ts';
import { hubClientOf } from './hub-reads.ts';
import { assertVisible } from './remote.ts';
import { LINK_ROW_ID, loadLink } from './repo.ts';
import { appLinkSeams } from './seams.ts';

/** The most one file may weigh (the hub's multipart ceiling for a P-Box file sent in one go). */
export const JOB_FILE_MAX_BYTES = 50 * 1024 * 1024;
const PIECE_BYTES = 8 * 1024 * 1024;

const MIME: Readonly<Record<string, string>> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.html': 'text/html',
  '.zip': 'application/zip',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/** The type the file is sent as (by its extension; the hub checks the bytes against its own allowlist). */
export const mimeOf = (name: string): string => MIME[path.extname(name).toLowerCase()] ?? 'application/octet-stream';

/** The hub's refusal codes that mean "not sent" rather than "broken"; anything else 4xx is reported the same way. */
const refused = (projectId: string, file: string, refusal: string): AppLinkJobFileSent => ({
  projectId,
  path: file,
  sent: false,
  refusal,
});

/**
 * The file `relative` inside `dir` (its resolved path and name; the SDK reads it a piece at a time), or a thrown `not_found` / `conflict` naming why not. Symlinks are
 * resolved first, so a link that points out of the project is refused like a path that does.
 */
async function readProjectFile(
  dir: string,
  dataFolder: string,
  relative: string,
): Promise<{ readonly name: string; readonly target: string }> {
  const clean = relative.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = clean.split('/').filter((part) => part !== '' && part !== '.');
  if (parts.length === 0 || parts.includes('..')) throw conflict('The path must be a file inside the project.');
  if (parts[0] === '.git' || parts[0] === dataFolder) throw conflict('That folder is not part of the project’s files.');
  const name = parts.at(-1) ?? '';
  if (/^\.env(\..*)?$/i.test(name)) throw conflict('An environment file is never sent.');
  const root = await realpath(dir);
  const target = await realpath(path.join(root, ...parts)).catch(() => {
    throw notFound('The file');
  });
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) throw conflict('The path leaves the project.');
  const info = await stat(target);
  if (!info.isFile()) throw conflict('The path is not a file.');
  if (info.size > JOB_FILE_MAX_BYTES) {
    throw conflict(`The file is ${String(info.size)} bytes; the hub takes at most ${String(JOB_FILE_MAX_BYTES)}.`);
  }
  return { name, target };
}

/** Sends `relative` (a path in project `projectId`) to the job's files; the hub's refusal is `sent: false`. */
export async function sendJobFile(
  services: AppServices,
  projectId: string,
  relative: string,
  offer = false,
): Promise<AppLinkJobFileSent> {
  await assertVisible(services, [projectId]).catch(() => {
    throw notFound('The project');
  });
  const principal = await localPrincipal(services.db, services.now());
  const project = await openForCode(services.db, services, principal, projectId, 'read');
  // The primary link's job (the person's picker's hub, ./hub-reads.ts), sent to that hub.
  const linkId = (await loadLink(services.db))?.id ?? LINK_ROW_ID;
  if (appLinkSeams.requireJobLink() && (await linkedJobOf(services.db, projectId, linkId)) === null)
    return refused(projectId, relative, 'not-linked');
  const file = await readProjectFile(project.dir, services.config.PROJECT_FOLDER, relative);
  const client = await hubClientOf(services, undefined, undefined, linkId);
  if (client === null) throw conflict('This app is not linked to a hub.');
  const transferId = randomUUID();
  try {
    await sendFileTransfer(client, {
      transferId,
      purpose: 'file',
      name: file.name.slice(0, 200),
      file: file.target,
      pieceBytes: PIECE_BYTES,
    });
    const placed = await client.placeJobFile({
      projectId,
      transferId,
      mimeType: mimeOf(file.name),
      // Asked for after the hub refused a direct add: it files a request for the job's file manager instead.
      ...(offer && appLinkSeams.honourOffer() ? { offer: true } : {}),
    });
    return {
      projectId,
      path: relative,
      sent: true,
      fileId: placed.fileId,
      launchSiteJobId: placed.launchSiteJobId,
      placement: placed.placement,
      ...(placed.offerId === undefined ? {} : { offerId: placed.offerId }),
    };
  } catch (error) {
    if (error instanceof AppLinkError) {
      if (error.status === 404 && error.detail['code'] === 'not_found') {
        throw new HttpError('unavailable', 'The hub cannot take files for a job yet (it has no route for it).');
      }
      if (error.status === 401) throw new HttpError('forbidden', `The hub refused this app (${error.code}).`);
      if (error.status >= 400 && error.status < 500) return refused(projectId, relative, error.code);
    }
    throw new HttpError('unavailable', 'The hub could not be reached.', { retryable: true });
  }
}
