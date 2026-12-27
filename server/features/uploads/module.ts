/**
 * The uploads module: chunked uploads into object storage (src/api/contract/uploads.ts; docs/api-contract.md ›
 * Uploads), per-organisation quotas (STORAGE_QUOTA_BYTES), signed download links (`GET /blobs/:id`), and the
 * collection of unfinished or unused uploads (the `uploads.gc` job).
 *
 *   create → PUT chunks 0,1,2… (each exactly chunkSizeBytes but the last; a repeated index replaces itself, a gap is
 *   a conflict) → complete (the bytes must add up to sizeBytes) | DELETE (cancel: idempotent)
 *
 * Other modules attach finished uploads to what they own with `addAttachmentRef` (./repo.ts); an upload nothing
 * references is deleted UPLOAD_EXPIRY_SECONDS after it finished.
 */
import { randomUUID } from 'node:crypto';
import { sql, type Kysely } from 'kysely';
import { beginIfLazy } from '../../core/db/sqlite.ts';
import { requestClientKey } from '../../core/http/client-ip.ts';
import { sizeText } from '../../core/storage/size-text.ts';
import { uploadLimitsOf } from '../storage/upload-limits.ts';
import {
  attachmentSchema,
  uploadCreateRequestSchema,
  uploadSessionSchema,
} from '../../../src/api/worker/http/uploads.ts';
import { conflict, HttpError, notFound, validation } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import { enqueue } from '../../core/jobs/queue.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { StorageNotFound } from '../../core/storage/storage.ts';
import { attachmentView, imageSize, uploadsDb, verifySignature, ATTACHMENT_COLUMNS, type UploadsDb } from './repo.ts';

const GC_JOB = 'uploads.gc';
/** Room for the request's own framing above a chunk. */
const BODY_SLACK = 64 * 1024;

function partsOf(value: unknown): { partNumber: number; etag: string }[] {
  const parts = typeof value === 'string' ? (JSON.parse(value) as unknown) : value;
  return Array.isArray(parts) ? (parts as { partNumber: number; etag: string }[]) : [];
}

/** The caller's own pending upload, locked for this transaction (chunks of one upload never interleave). */
async function pendingUpload(db: UploadsDb, uploadId: string, userId: string) {
  if (!isUuid(uploadId)) throw notFound('The upload');
  const row = await db
    .selectFrom('attachments')
    .selectAll()
    .where('id', '=', uploadId)
    .where('user_id', '=', userId)
    .executeTakeFirst();
  if (row === undefined) throw notFound('The upload');
  if (row.status !== 'pending') throw conflict('This upload is already complete.');
  return row;
}

/** Queues a collection at `runAt` (rounded up to the minute: uploads finishing together share one run). */
export async function scheduleGc(db: UploadsDb, runAt: Date) {
  const minute = Math.ceil(runAt.getTime() / 60_000) * 60_000;
  await enqueue(db, GC_JOB, {}, { runAt: new Date(minute), dedupeKey: `${GC_JOB}:${String(minute)}` });
}

/** Deletes expired pending uploads and finished ones nothing references; reschedules itself while any remain. */
async function collect(services: AppServices): Promise<void> {
  // System scope, on purpose: collection spans every organisation.
  const db = uploadsDb(services.db);
  const now = services.now();
  const cutoff = new Date(now.getTime() - services.config.UPLOAD_EXPIRY_SECONDS * 1000);
  const doomed = await db
    .selectFrom('attachments as a')
    .select(['a.id', 'a.storage_key', 'a.multipart_id', 'a.status'])
    .where((eb) =>
      eb.or([
        eb.and([eb('a.status', '=', 'pending'), eb('a.expires_at', '<', now)]),
        eb.and([
          eb('a.status', '=', 'complete'),
          eb('a.completed_at', '<', cutoff),
          eb.not(
            eb.exists(
              eb.selectFrom('attachment_refs as r').select('r.owner_id').whereRef('r.attachment_id', '=', 'a.id'),
            ),
          ),
        ]),
      ]),
    )
    .limit(500)
    .execute();
  for (const row of doomed) {
    try {
      if (row.status === 'pending' && row.multipart_id !== null) {
        await services.storage.abortMultipart(row.storage_key, row.multipart_id);
      }
      await services.storage.delete(row.storage_key);
      await db.deleteFrom('attachments').where('id', '=', row.id).execute();
    } catch (error) {
      services.log.warn({ err: error, attachmentId: row.id }, 'uploads.gc: could not delete an upload');
    }
  }
  // The next one due: a pending upload's expiry, or an unreferenced upload's.
  const next = await db
    .selectFrom('attachments as a')
    .select((eb) => eb.fn.min('a.expires_at').as('due'))
    .where((eb) =>
      eb.or([
        eb('a.status', '=', 'pending'),
        eb.not(
          eb.exists(
            eb.selectFrom('attachment_refs as r').select('r.owner_id').whereRef('r.attachment_id', '=', 'a.id'),
          ),
        ),
      ]),
    )
    .executeTakeFirst();
  const nextDue = (next?.due ?? null) as Date | string | null;
  if (nextDue !== null) {
    const due = new Date(Math.max(new Date(nextDue).getTime(), now.getTime() + 60_000) + 1000);
    await scheduleGc(db, due);
  }
}

/** An upload's chunk or its completion: the requests a big upload sends many of. */
const UPLOAD_DATA = /^\/v1\/uploads\/[^/?]+\/(?:chunks\/\d+|complete)(?:\?|$)/;
/** How many times the global per-client limit an upload's own bucket allows (a 5 MiB chunk each: 2.5 GB/s at 600). */
const UPLOAD_DATA_FACTOR = 50;

export const uploadsModule = defineModule({
  id: 'uploads',
  migrations: new URL('./migrations/', import.meta.url),
  // An upload's chunks count in a bucket of their own (2026-12-11: a large project's upload sent ~20 chunks a
  // second and the global limit, 600 a minute, refused it from chunk ~600 on, and the person's page with it). Each
  // chunk already belongs to an upload the person started, within its declared size and the upload limits.
  hooks: {
    rateLimitBucket: (request, services) =>
      request.method !== 'GET' && UPLOAD_DATA.test(request.url)
        ? {
            bucket: 'uploads.data',
            key: requestClientKey(request, services.config.TRUST_PROXY),
            limit: services.config.RATE_LIMIT_PER_MINUTE * UPLOAD_DATA_FACTOR,
          }
        : null,
  },
  jobs: (services) => ({ [GC_JOB]: () => collect(services) }),

  routes(routes, services) {
    const { config } = services;

    routes.add(
      'createUpload',
      { body: uploadCreateRequestSchema, response: uploadSessionSchema },
      async ({ body, ctx }) => {
        const principal = signedIn(ctx);
        const orgId = principal.org?.id;
        if (orgId === undefined) throw validation('Pick an organisation first.');
        const name = body.name.trim();
        if (name === '' || name.length > 255) throw validation('The file name needs 1–255 characters.');
        // The limits a server admin set in Settings, else this server's defaults (../storage/upload-limits.ts).
        const limits = await uploadLimitsOf(services);
        if (limits.uploadMaxBytes > 0 && body.sizeBytes > limits.uploadMaxBytes) {
          throw validation(
            `${name} is ${sizeText(body.sizeBytes)}; this server accepts files up to ${sizeText(limits.uploadMaxBytes)}. An admin can raise it in Settings › Projects & data › Uploads and imports.`,
          );
        }
        const db = uploadsDb(ctx.db);
        const id = randomUUID();
        const storageKey = `${orgId}/${id}`;
        // Started before anything is written (storage IO never inside the write transaction); a refusal below
        // leaves an unused multipart upload, which the store expires.
        const multipartId =
          body.sizeBytes === 0
            ? null
            : await services.storage.startMultipart(storageKey, body.mimeType || 'application/octet-stream');
        if (limits.storageQuotaBytes > 0) {
          // One quota decision at a time per organisation: two uploads cannot both take the last free bytes. The
          // request's handle is lazy (reads on the read connections until its first write), so the write
          // transaction begins here and the sum is read inside it.
          await beginIfLazy(ctx.db as unknown as Kysely<unknown>);
          const used = await db
            .selectFrom('attachments')
            .select((eb) => eb.fn.coalesce(eb.fn.sum<string>('size_bytes'), sql<string>`0`).as('used'))
            .where('org_id', '=', orgId)
            .executeTakeFirstOrThrow();
          if (Number(used.used) + body.sizeBytes > limits.storageQuotaBytes) {
            throw new HttpError(
              'quota_exceeded',
              `Your organisation’s storage is full: ${sizeText(Number(used.used))} of ${sizeText(limits.storageQuotaBytes)} is used and ${name} needs ${sizeText(body.sizeBytes)}. Delete some files, or an admin can raise it in Settings › Projects & data › Uploads and imports.`,
            );
          }
        }
        const now = services.now();
        const expires = new Date(now.getTime() + config.UPLOAD_EXPIRY_SECONDS * 1000);
        await db
          .insertInto('attachments')
          .values({
            id,
            org_id: orgId,
            user_id: principal.userId,
            name,
            mime_type: body.mimeType || 'application/octet-stream',
            size_bytes: body.sizeBytes,
            status: 'pending',
            storage_key: storageKey,
            multipart_id: multipartId,
            next_index: 0,
            received_bytes: 0,
            parts: '[]',
            conversation_id:
              body.conversationId !== undefined && isUuid(body.conversationId) ? body.conversationId : null,
            width: null,
            height: null,
            created_at: now,
            expires_at: expires,
            completed_at: null,
          })
          .execute();
        // In the request's transaction (an outbox: no upload, no collection run).
        await scheduleGc(db, new Date(expires.getTime() + 60_000));
        return { uploadId: id, chunkSizeBytes: config.UPLOAD_CHUNK_BYTES };
      },
    );

    routes.add(
      'uploadChunk',
      { response: null, bodyLimit: config.UPLOAD_CHUNK_BYTES + BODY_SLACK },
      async ({ path, ctx }) => {
        const principal = signedIn(ctx);
        const raw = ctx.request.body;
        if (!(raw instanceof Uint8Array)) throw validation('Send the chunk as application/octet-stream.');
        const index = Number(path.index);
        if (!Number.isInteger(index) || index < 0 || String(index) !== path.index) {
          throw validation('The chunk index is a whole number from 0.');
        }
        const db = uploadsDb(ctx.db);
        const row = await pendingUpload(db, path.uploadId, principal.userId);
        const size = Number(row.size_bytes);
        const chunk = config.UPLOAD_CHUNK_BYTES;
        const retry = index === row.next_index - 1;
        if (index !== row.next_index && !retry) {
          throw conflict(`Expected chunk ${String(row.next_index)}, got ${String(index)}.`);
        }
        const offset = index * chunk;
        const expected = size === 0 ? 0 : Math.min(chunk, size - offset);
        if (expected < 0 || raw.byteLength !== expected) {
          throw validation(
            `Chunk ${String(index)} must be ${String(Math.max(expected, 0))} bytes, got ${String(raw.byteLength)}.`,
          );
        }
        if (row.multipart_id === null) {
          // An empty file: its one empty chunk.
          await db.updateTable('attachments').set({ next_index: 1 }).where('id', '=', row.id).execute();
          return null;
        }
        const part = await services.storage.putPart(row.storage_key, row.multipart_id, index + 1, raw);
        const parts = partsOf(row.parts).filter((stored) => stored.partNumber !== part.partNumber);
        parts.push(part);
        await db
          .updateTable('attachments')
          .set({
            next_index: index + 1,
            received_bytes: Math.min(size, offset + raw.byteLength),
            parts: JSON.stringify(parts),
          })
          .where('id', '=', row.id)
          .execute();
        return null;
      },
    );

    routes.add('completeUpload', { response: attachmentSchema }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      const db = uploadsDb(ctx.db);
      const row = await pendingUpload(db, path.uploadId, principal.userId);
      const size = Number(row.size_bytes);
      let dimensions: { width: number; height: number } | null = null;
      if (row.multipart_id === null) {
        if (row.next_index < 1) throw conflict('Send the (empty) chunk 0 first.');
        await services.storage.put(row.storage_key, new Uint8Array(0), row.mime_type);
      } else {
        if (Number(row.received_bytes) !== size) {
          throw conflict(`Received ${String(row.received_bytes)} of ${String(size)} bytes: send the rest first.`);
        }
        const parts = partsOf(row.parts).sort((a, b) => a.partNumber - b.partNumber);
        await services.storage.completeMultipart(row.storage_key, row.multipart_id, parts);
        if (row.mime_type.startsWith('image/')) {
          dimensions = imageSize(await services.storage.head(row.storage_key, 64 * 1024));
        }
      }
      const now = services.now();
      const done = await db
        .updateTable('attachments')
        .set({
          status: 'complete',
          multipart_id: null,
          parts: '[]',
          completed_at: now,
          // Nothing uses it yet: collected after this unless a message or a file takes it.
          expires_at: new Date(now.getTime() + config.UPLOAD_EXPIRY_SECONDS * 1000),
          width: dimensions?.width ?? null,
          height: dimensions?.height ?? null,
        })
        .where('id', '=', row.id)
        .returning(ATTACHMENT_COLUMNS)
        .executeTakeFirstOrThrow();
      return attachmentView(config, done, now);
    });

    routes.add('cancelUpload', { response: null }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      if (!isUuid(path.uploadId)) return null;
      const db = uploadsDb(ctx.db);
      const row = await db
        .selectFrom('attachments')
        .select(['id', 'status', 'storage_key', 'multipart_id'])
        .where('id', '=', path.uploadId)
        .where('user_id', '=', principal.userId)
        .executeTakeFirst();
      // Idempotent: an unknown or already-dropped upload is gone already. A finished one is not an upload any more.
      if (row?.status !== 'pending') return null;
      if (row.multipart_id !== null) await services.storage.abortMultipart(row.storage_key, row.multipart_id);
      await db.deleteFrom('attachments').where('id', '=', row.id).execute();
      return null;
    });
  },

  http(app, services) {
    // A signed link's bytes. Images show inline; anything else downloads (never rendered as a page of this origin).
    app.get<{ Params: { id: string }; Querystring: { expires?: string; sig?: string } }>(
      '/blobs/:id',
      async (request, reply) => {
        const { id } = request.params;
        const { expires = '', sig = '' } = request.query;
        if (!isUuid(id) || !verifySignature(services.config, id, expires, sig, services.now())) {
          return reply
            .code(404)
            .send(new HttpError('not_found', 'This link does not exist or has expired.').body(request.id));
        }
        // System scope: the signature is the permission (a link the server handed to a member).
        const row = await uploadsDb(services.db)
          .selectFrom('attachments')
          .select(['storage_key', 'mime_type', 'name', 'size_bytes'])
          .where('id', '=', id)
          .where('status', '=', 'complete')
          .executeTakeFirst();
        if (row === undefined)
          return reply.code(404).send(new HttpError('not_found', 'This file was deleted.').body(request.id));
        try {
          const body = await services.storage.get(row.storage_key);
          const inline = /^image\/(png|jpeg|gif|webp|avif)$/.test(row.mime_type);
          return await reply
            .header('content-type', inline ? row.mime_type : 'application/octet-stream')
            .header('content-length', String(row.size_bytes))
            .header(
              'content-disposition',
              `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.name)}`,
            )
            .header('x-content-type-options', 'nosniff')
            .header('content-security-policy', "default-src 'none'; sandbox")
            .header('cache-control', 'private, max-age=3600')
            .send(body);
        } catch (error) {
          if (error instanceof StorageNotFound) {
            return reply.code(404).send(new HttpError('not_found', 'This file is missing.').body(request.id));
          }
          throw error;
        }
      },
    );
  },
});
