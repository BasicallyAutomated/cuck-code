/**
 * The documents module (src/api/contract/documents.ts; issue engine-documents-assistants): the markdown documents (and
 * spreadsheets) the chat canvas opens, edits and steps through. A reply's `document` card names a document and a
 * version; the canvas reads it here, saves under optimistic concurrency, and lists every version.
 *
 * Who sees what: a document is its owner's (every query names the owner, like a session's `user_id`); anyone else's
 * answers `not_found`. Every change names the version it was made from: a newer one on the server answers `conflict`
 * and changes nothing (the client reloads, or sends its text again with the newer version). Each change that alters
 * something is a new version, kept whole: `listDocumentVersions` lists them oldest first, and `getDocumentVersion`
 * answers the document as it was. A save that changes nothing answers the document as it is.
 *
 * Not served: `assistSheet` (the spreadsheet assistant of the Documents tab, which this build does not ship).
 *
 *   ./repo.ts    tables, views, the derived excerpt and search text, the sheet checks
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import * as z from 'zod';
import type { DocumentKind, SheetContent } from '../../../src/api/contract/index.ts';
import {
  createDocumentRequestSchema,
  deleteDocumentResultSchema,
  documentListSchema,
  documentVersionListSchema,
  markdownDocumentSchema,
  updateDocumentRequestSchema,
} from '../../../src/api/worker/http/documents.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import {
  blankSheet,
  checkSheet,
  derived,
  documentOr404,
  documentsDb,
  documentView,
  keepVersion,
  summaryView,
  versionView,
} from './repo.ts';

const listQuery = z.object({
  q: z.string().max(500).optional(),
  sort: z.enum(['updated', 'title', 'created']).optional(),
});

function ownerOf(ctx: HandlerContext): { userId: string; orgId: string } {
  const principal = signedIn(ctx);
  const orgId = principal.org?.id;
  if (orgId === undefined) throw validation('Pick an organisation first.');
  return { userId: principal.userId, orgId };
}

const sameSheet = (a: SheetContent | null, b: SheetContent | null): boolean => JSON.stringify(a) === JSON.stringify(b);

export const canvasDocumentsModule = defineModule({
  id: 'documents',
  migrations: new URL('./migrations/', import.meta.url),

  routes(routes, services) {
    routes.add('listDocuments', { query: listQuery, response: documentListSchema }, async ({ query, ctx }) => {
      const { userId } = ownerOf(ctx);
      const needle = query.q?.trim().toLocaleLowerCase() ?? '';
      let select = documentsDb(ctx.db)
        .selectFrom('documents')
        .select(['id', 'kind', 'title', 'excerpt', 'created_at', 'updated_at', 'version'])
        .where('owner_id', '=', userId);
      if (needle !== '') select = select.where(sql<boolean>`instr(search_text, ${needle}) > 0`);
      switch (query.sort ?? 'updated') {
        case 'updated':
          select = select.orderBy('updated_at', 'desc');
          break;
        case 'created':
          select = select.orderBy('created_at', 'desc');
          break;
        case 'title':
          select = select.orderBy(sql`lower(title)`);
          break;
      }
      const rows = await select.orderBy('id').execute();
      return { items: rows.map(summaryView) };
    });

    routes.add('getDocument', { response: markdownDocumentSchema }, async ({ path, ctx }) => {
      const { userId } = ownerOf(ctx);
      return documentView(await documentOr404(documentsDb(ctx.db), userId, path.documentId));
    });

    routes.add(
      'createDocument',
      { body: createDocumentRequestSchema, response: markdownDocumentSchema },
      async ({ body, ctx }) => {
        const { userId, orgId } = ownerOf(ctx);
        const kind: DocumentKind = body.kind ?? 'markdown';
        if (kind === 'markdown' && body.sheet !== undefined) throw validation('Only a spreadsheet has sheet content.');
        const sheet = kind === 'sheet' ? (body.sheet ?? blankSheet()) : null;
        if (sheet !== null) checkSheet(sheet);
        const text = kind === 'sheet' ? '' : body.body;
        const now = services.now();
        const row = {
          id: randomUUID(),
          owner_id: userId,
          kind,
          title: body.title,
          body: text,
          version: 1,
          created_at: now,
          updated_at: now,
        };
        await transaction(documentsDb(ctx.db), async (db) => {
          await db
            .insertInto('documents')
            .values({
              ...row,
              org_id: orgId,
              sheet: sheet === null ? null : JSON.stringify(sheet),
              ...derived(kind, body.title, text, sheet),
            })
            .execute();
          await keepVersion(db, { ...row, sheet }, now);
        });
        return documentView({ ...row, sheet });
      },
    );

    routes.add(
      'updateDocument',
      { body: updateDocumentRequestSchema, response: markdownDocumentSchema },
      async ({ path, body, ctx }) => {
        const { userId } = ownerOf(ctx);
        if (body.sheet !== undefined) checkSheet(body.sheet);
        // One transaction: two saves from the same version never both win.
        return transaction(documentsDb(ctx.db), async (db) => {
          const current = await documentOr404(db, userId, path.documentId);
          if (body.version !== current.version) {
            throw conflict(
              'The document changed since this version: reload it, or send the change again with the current version.',
            );
          }
          if (current.kind === 'markdown' && body.sheet !== undefined) {
            throw validation('Only a spreadsheet has sheet content.');
          }
          if (current.kind === 'sheet' && body.body !== undefined && body.body !== '') {
            throw validation('A spreadsheet has no text body: send its content as `sheet`.');
          }
          const before = current.sheet === null ? null : (documentView(current).sheet ?? null);
          const next = {
            title: body.title ?? current.title,
            body: current.kind === 'sheet' ? '' : (body.body ?? current.body),
            sheet: body.sheet ?? before,
          };
          if (next.title === current.title && next.body === current.body && sameSheet(next.sheet, before)) {
            return documentView(current);
          }
          const now = services.now();
          const version = current.version + 1;
          await db
            .updateTable('documents')
            .set({
              title: next.title,
              body: next.body,
              sheet: next.sheet === null ? null : JSON.stringify(next.sheet),
              ...derived(current.kind, next.title, next.body, next.sheet),
              version,
              updated_at: now,
            })
            .where('id', '=', current.id)
            .execute();
          await keepVersion(db, { ...current, ...next, version }, now);
          return documentView({ ...current, ...next, version, updated_at: now });
        });
      },
    );

    routes.add('deleteDocument', { response: deleteDocumentResultSchema }, async ({ path, ctx }) => {
      const { userId } = ownerOf(ctx);
      return transaction(documentsDb(ctx.db), async (db) => {
        const current = await documentOr404(db, userId, path.documentId);
        await db.deleteFrom('documents').where('id', '=', current.id).execute();
        return { id: current.id };
      });
    });

    routes.add('listDocumentVersions', { response: documentVersionListSchema }, async ({ path, ctx }) => {
      const { userId } = ownerOf(ctx);
      const db = documentsDb(ctx.db);
      const current = await documentOr404(db, userId, path.documentId);
      const rows = await db
        .selectFrom('document_versions')
        .select(['version', 'created_at', 'author', 'action', 'summary'])
        .where('document_id', '=', current.id)
        .orderBy('version')
        .execute();
      return { documentId: current.id, items: rows.map(versionView) };
    });

    routes.add('getDocumentVersion', { response: markdownDocumentSchema }, async ({ path, ctx }) => {
      const { userId } = ownerOf(ctx);
      const db = documentsDb(ctx.db);
      const current = await documentOr404(db, userId, path.documentId);
      const version = /^\d{1,9}$/.test(path.version) ? Number(path.version) : Number.NaN;
      const row = Number.isNaN(version)
        ? undefined
        : await db
            .selectFrom('document_versions')
            .select(['title', 'body', 'sheet', 'created_at', 'version'])
            .where('document_id', '=', current.id)
            .where('version', '=', version)
            .executeTakeFirst();
      if (row === undefined) throw notFound('The document version');
      // The document as it was: its id, kind and creation time, that version's content and time.
      return documentView({
        id: current.id,
        kind: current.kind,
        title: row.title,
        body: row.body,
        sheet: row.sheet,
        created_at: current.created_at,
        updated_at: row.created_at,
        version: row.version,
      });
    });
  },
});
