/**
 * The files module: the organisation's drive (src/api/contract/files.ts). Folders nest; a file is a finished upload
 * (uploads module) filed into a folder, which keeps its attachment referenced (so it is never collected). Listings
 * page by keyset in the contract's order: folders first, then name, newest or largest.
 *
 *   ./repo.ts  the table, the view, the sort keys, the name and folder checks
 *   ./seed.ts  a demo drive
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import * as z from 'zod';
import {
  createFileRequestSchema,
  createFolderRequestSchema,
  fileDetailsSchema,
  fileEntrySchema,
  fileListFilterSchema,
  filePageSchema,
  renameFileRequestSchema,
} from '../../../src/api/worker/http/files.ts';
import { notFound, validation } from '../../core/errors.ts';
import { pageQueryShape } from '../../../src/api/worker/schemas.ts';
import { keysetPage } from '../../core/db/paging.ts';
import { containsInsensitive, containsPattern } from '../../core/db/portable.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import { defineModule } from '../../core/module.ts';
import { addAttachmentRef, attachmentsFor, dropAttachmentRefs } from '../uploads/repo.ts';
import {
  ancestorsOf,
  checkFolder,
  checkName,
  entries,
  entryOr404,
  entryView,
  FILE_REF,
  filesDb,
  keyOf,
  lockNames,
  sortKeys,
  subtreeOf,
  type FilesDb,
} from './repo.ts';

const listFilesQuery = z.object({ ...fileListFilterSchema.unwrap().shape, ...pageQueryShape });

function orgOf(ctx: HandlerContext): { userId: string; orgId: string } {
  const principal = signedIn(ctx);
  const orgId = principal.org?.id;
  if (orgId === undefined) throw validation('Pick an organisation first.');
  return { userId: principal.userId, orgId };
}

/** A folder's contents changed: its time moves (its item count is read live). */
async function touch(db: FilesDb, folderId: string | null, now: Date): Promise<void> {
  if (folderId !== null)
    await db.updateTable('file_entries').set({ updated_at: now }).where('id', '=', folderId).execute();
}

export const filesModule = defineModule({
  id: 'files',
  migrations: new URL('./migrations/', import.meta.url),

  hooks: {
    // Moderation: what a reported file was (its name and owner), read as the reporter sees the drive.
    async describeReportTarget(db, target) {
      if (target.kind !== 'file') return null;
      const entry = await entryOr404(filesDb(db), target.id);
      return { label: entry.name, subjectId: entry.owner_id, excerpt: '', context: [] };
    },
  },

  routes(routes, services) {
    const { config } = services;
    const view = async (db: FilesDb, id: string) => entryView(config, await entryOr404(db, id), services.now());

    routes.add('listFiles', { query: listFilesQuery, response: filePageSchema }, async ({ query, ctx }) => {
      const db = filesDb(ctx.db);
      const sort = query.sort ?? 'name';
      const needle = query.q?.trim() ?? '';
      let base = entries(db);
      if (needle !== '') {
        const pattern = containsPattern(needle);
        base = base.where((eb) => containsInsensitive(db, eb.ref('f.name'), pattern));
      } else if (query.ownerId !== undefined) {
        base = isUuid(query.ownerId)
          ? base.where('f.kind', '=', 'file').where('f.owner_id', '=', query.ownerId)
          : base.where(sql<boolean>`false`);
      } else if (query.flat !== true) {
        const folderId = query.folderId ?? null;
        await checkFolder(db, folderId);
        base = base.where((eb) =>
          folderId === null ? eb('f.parent_id', 'is', null) : eb('f.parent_id', '=', folderId),
        );
      }
      if (query.flat === true) base = base.where('f.kind', '=', 'file');
      const now = services.now();
      return keysetPage(
        query,
        sortKeys(sort),
        (slice) => base.where(slice.where).orderBy(slice.order).limit(slice.limit).execute(),
        (row) => keyOf(sort, row),
        (row) => entryView(config, row, now),
      );
    });

    routes.add('getFile', { response: fileDetailsSchema }, async ({ path, ctx }) => {
      const db = filesDb(ctx.db);
      const row = await entryOr404(db, path.fileId);
      return { ...entryView(config, row, services.now()), ancestors: await ancestorsOf(db, row.parent_id) };
    });

    routes.add(
      'renameFile',
      { body: renameFileRequestSchema, response: fileEntrySchema },
      async ({ path, body, ctx }) => {
        const { orgId } = orgOf(ctx);
        const db = filesDb(ctx.db);
        const row = await entryOr404(db, path.fileId);
        await lockNames(db, orgId, row.parent_id);
        const name = await checkName(db, body.name, row.parent_id, row.id);
        await db
          .updateTable('file_entries')
          .set({ name, updated_at: services.now() })
          .where('id', '=', row.id)
          .execute();
        return view(db, row.id);
      },
    );

    routes.add('deleteFile', { response: null }, async ({ path, ctx }) => {
      const db = filesDb(ctx.db);
      const row = await entryOr404(db, path.fileId);
      const doomed = await subtreeOf(db, row.id);
      await dropAttachmentRefs(
        db,
        FILE_REF,
        doomed.map((entry) => entry.id),
      );
      // The folder's children go with it (on delete cascade); their attachments are collected later.
      await db.deleteFrom('file_entries').where('id', '=', row.id).execute();
      await touch(db, row.parent_id, services.now());
      return null;
    });

    routes.add(
      'createFolder',
      { body: createFolderRequestSchema, response: fileEntrySchema },
      async ({ body, ctx }) => {
        const { userId, orgId } = orgOf(ctx);
        const db = filesDb(ctx.db);
        await checkFolder(db, body.parentId);
        await lockNames(db, orgId, body.parentId);
        const name = await checkName(db, body.name, body.parentId);
        const id = randomUUID();
        const now = services.now();
        await db
          .insertInto('file_entries')
          .values({
            id,
            org_id: orgId,
            owner_id: userId,
            parent_id: body.parentId,
            kind: 'folder',
            name,
            attachment_id: null,
            created_at: now,
            updated_at: now,
          })
          .execute();
        await touch(db, body.parentId, now);
        return view(db, id);
      },
    );

    routes.add('createFile', { body: createFileRequestSchema, response: fileEntrySchema }, async ({ body, ctx }) => {
      const { userId, orgId } = orgOf(ctx);
      const db = filesDb(ctx.db);
      await checkFolder(db, body.folderId);
      const attachment = isUuid(body.attachmentId)
        ? (await attachmentsFor(db, [body.attachmentId])).get(body.attachmentId)
        : undefined;
      if (attachment === undefined) throw notFound('The upload');
      // A second upload of the same name sits beside the first: both are kept.
      const id = randomUUID();
      const now = services.now();
      await db
        .insertInto('file_entries')
        .values({
          id,
          org_id: orgId,
          owner_id: userId,
          parent_id: body.folderId,
          kind: 'file',
          name: attachment.name,
          attachment_id: attachment.id,
          created_at: attachment.created_at,
          updated_at: now,
        })
        .execute();
      await addAttachmentRef(db, { attachmentId: attachment.id, orgId, ownerKind: FILE_REF, ownerId: id });
      await touch(db, body.folderId, now);
      await services.hooks.emitEvent(db, {
        orgId,
        type: 'file.uploaded',
        // A file is its owner's: only their own webhooks hear of it.
        audience: [userId],
        data: {
          file: { id, title: attachment.name },
          mimeType: attachment.mime_type,
          sizeBytes: Number(attachment.size_bytes),
          uploadedBy: userId,
        },
      });
      return view(db, id);
    });
  },
});
