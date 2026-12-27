/**
 * What a person does on a shared copy (A4g.10), over `CoEditService` and nothing HTTP: the routes
 * (./people-routes.ts) check the project and the person's right to it, then call these.
 *
 *   sync    join or stay, say where the cursor is, and read what changed since a revision (or the whole text)
 *   edit    edits written against a revision: rebased, refused inside an agent's claim, applied together
 *   leave   gone from the file at once
 *   write   save the copy to the disk (the copy's one disk write)
 */
import type { CheckView, PeopleSync } from './people-views.ts';
import { peopleSyncOf } from './people-views.ts';
import type { CoEditService } from './service.ts';
import type { SharedFile } from './shared-file.ts';
import type { TextOp } from './text.ts';
import { CoEditError } from './types.ts';

export interface Who {
  readonly id: string;
  readonly name: string;
}

export interface SyncRequest {
  readonly path: string;
  /** The revision the browser holds; null: it holds none (the first call, or it lost track). */
  readonly since: number | null;
  readonly cursor: { readonly revision: number; readonly anchor: number; readonly head: number } | null;
}

async function copyOf(service: CoEditService, projectId: string, path: string, open: boolean): Promise<SharedFile> {
  const file = open ? await service.openForPeople(projectId, path) : service.get(projectId, path);
  if (file === null) throw new CoEditError('not_shared', 'nobody is editing that file together');
  return file;
}

function present(file: SharedFile, who: Who): void {
  file.joinPerson(who.id, who.name);
}

export async function sync(
  service: CoEditService,
  projectId: string,
  who: Who,
  request: SyncRequest,
): Promise<PeopleSync> {
  const file = await copyOf(service, projectId, request.path, true);
  present(file, who);
  if (request.cursor === null) file.keepPerson(who.id);
  else file.cursor(who.id, request.cursor.revision, request.cursor);
  let ops: ReturnType<SharedFile['opsSince']> | null = null;
  if (request.since !== null) {
    try {
      ops = file.opsSince(request.since);
    } catch (error) {
      // Too old to replay (or from before a restart): the browser starts over from the text.
      if (!(error instanceof CoEditError) || error.code !== 'stale_revision') throw error;
    }
  }
  return peopleSyncOf(file, who.id, ops);
}

export interface EditRequest {
  readonly path: string;
  readonly revision: number;
  readonly edits: readonly TextOp[];
}

export async function edit(
  service: CoEditService,
  projectId: string,
  who: Who,
  request: EditRequest,
): Promise<{ readonly revision: number; readonly applied: number }> {
  const file = await copyOf(service, projectId, request.path, false);
  if (!file.people().some((person) => person.id === who.id)) {
    throw new CoEditError('not_joined', 'open the shared file first');
  }
  file.keepPerson(who.id);
  const applied = file.editByPerson(who.id, request.revision, request.edits);
  return { revision: file.revision, applied: applied.length };
}

export async function leave(service: CoEditService, projectId: string, who: Who, path: string): Promise<void> {
  await service.leavePerson(projectId, path, who.id);
}

export async function write(
  service: CoEditService,
  projectId: string,
  who: Who,
  path: string,
): Promise<{ readonly revision: number }> {
  const file = await copyOf(service, projectId, path, false);
  return { revision: await file.writeByPerson(who.id) };
}

export type { CheckView, PeopleSync };
