/**
 * The uploads module's tables, the Attachment view (with its signed download link), and the helpers other modules
 * use: `attachmentsFor` (a message's or a file's attachments), `addAttachmentRef` / `dropAttachmentRefs` (what keeps
 * a finished upload from being collected).
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { Attachment } from '../../../src/api/contract/index.ts';
import type { ServerConfig } from '../../core/config.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { secretFor } from '../../core/secrets/app-keys.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type UploadsTables = {
  attachments: {
    id: string;
    org_id: string;
    user_id: string | null;
    name: string;
    mime_type: string;
    size_bytes: string | number;
    status: 'pending' | 'complete';
    storage_key: string;
    multipart_id: string | null;
    next_index: number;
    received_bytes: string | number;
    parts: string | readonly { partNumber: number; etag: string }[];
    conversation_id: string | null;
    width: number | null;
    height: number | null;
    created_at: Date;
    expires_at: Date;
    completed_at: Date | null;
  };
  attachment_refs: {
    attachment_id: string;
    org_id: string;
    owner_kind: string;
    owner_id: string;
  };
};

export type UploadsDb = Kysely<CoreTables & UploadsTables>;

export const uploadsDb = (db: Kysely<CoreTables>): UploadsDb => db.$extendTables<UploadsTables>();

export type AttachmentRow = Pick<
  UploadsTables['attachments'],
  'id' | 'name' | 'mime_type' | 'size_bytes' | 'status' | 'width' | 'height' | 'created_at'
>;

export const ATTACHMENT_COLUMNS = [
  'id',
  'name',
  'mime_type',
  'size_bytes',
  'status',
  'width',
  'height',
  'created_at',
] as const;

// ── signed download links ───────────────────────────────────────────────────────────────────────────────

const signature = (secret: string, id: string, expires: number) =>
  createHmac('sha256', secret)
    .update(`blob:${id}:${String(expires)}`)
    .digest('base64url');

/**
 * A download link that works for DOWNLOAD_URL_TTL without a token (an <img src>, a share). Its expiry is rounded to
 * the hour so a page's links are stable between reloads (browsers cache them).
 */
export function signedUrl(config: ServerConfig, id: string, now: Date): string {
  const hour = 3600;
  const expires = Math.ceil((now.getTime() / 1000 + config.DOWNLOAD_URL_TTL) / hour) * hour;
  const base = (config.PUBLIC_URL ?? `http://localhost:${String(config.PORT)}`).replace(/\/+$/, '');
  return `${base}/blobs/${id}?expires=${String(expires)}&sig=${signature(secretFor(config, 'uploads'), id, expires)}`;
}

export function verifySignature(config: ServerConfig, id: string, expires: string, sig: string, now: Date): boolean {
  const at = Number(expires);
  if (!Number.isSafeInteger(at) || at * 1000 < now.getTime()) return false;
  const expected = Buffer.from(signature(secretFor(config, 'uploads'), id, at));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function attachmentView(config: ServerConfig, row: AttachmentRow, now: Date): Attachment {
  return {
    id: row.id,
    name: row.name,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    url: row.status === 'complete' ? signedUrl(config, row.id, now) : null,
    ...(row.width === null ? {} : { width: row.width }),
    ...(row.height === null ? {} : { height: row.height }),
    createdAt: row.created_at.toISOString(),
  };
}

/** The finished attachments among `ids`, by id (in the tenant's scope: another organisation's are absent). */
export async function attachmentsFor(
  db: Kysely<CoreTables>,
  ids: readonly string[],
): Promise<Map<string, AttachmentRow>> {
  if (ids.length === 0) return new Map();
  const rows = await uploadsDb(db)
    .selectFrom('attachments')
    .select(ATTACHMENT_COLUMNS)
    .where('id', 'in', ids)
    .where('status', '=', 'complete')
    .execute();
  return new Map(rows.map((row) => [row.id, row]));
}

/** Marks `attachmentId` as used by an owner (`message`, `file`): it is kept while any reference remains. */
export async function addAttachmentRef(
  db: Kysely<CoreTables>,
  ref: { readonly attachmentId: string; readonly orgId: string; readonly ownerKind: string; readonly ownerId: string },
): Promise<void> {
  await uploadsDb(db)
    .insertInto('attachment_refs')
    .values({ attachment_id: ref.attachmentId, org_id: ref.orgId, owner_kind: ref.ownerKind, owner_id: ref.ownerId })
    .onConflict((conflict) => conflict.doNothing())
    .execute();
}

/** Drops an owner's references (its attachments are collected later, when nothing else uses them). */
export async function dropAttachmentRefs(
  db: Kysely<CoreTables>,
  ownerKind: string,
  ownerIds: readonly string[],
): Promise<void> {
  if (ownerIds.length === 0) return;
  await uploadsDb(db)
    .deleteFrom('attachment_refs')
    .where('owner_kind', '=', ownerKind)
    .where('owner_id', 'in', ownerIds)
    .execute();
}

// ── image size ──────────────────────────────────────────────────────────────────────────────────────────

/** An image's pixel size from its first bytes (PNG, GIF, WebP, JPEG), or null. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = (offset: number, ascii: string) => {
    if (bytes.length < offset + ascii.length) return false;
    for (let index = 0; index < ascii.length; index += 1) {
      if (bytes[offset + index] !== ascii.charCodeAt(index)) return false;
    }
    return true;
  };
  if (at(1, 'PNG') && bytes.length >= 24) return { width: view.getUint32(16), height: view.getUint32(20) };
  if (at(0, 'GIF8') && bytes.length >= 10) return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  if (at(0, 'RIFF') && at(8, 'WEBP') && bytes.length >= 30) {
    if (at(12, 'VP8X')) {
      const w = 1 + (view.getUint16(24, true) | ((bytes[26] ?? 0) << 16));
      const h = 1 + (view.getUint16(27, true) | ((bytes[29] ?? 0) << 16));
      return { width: w, height: h };
    }
    if (at(12, 'VP8 ')) return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    if (at(12, 'VP8L')) {
      const bits = view.getUint32(21, true);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1] ?? 0;
      const length = view.getUint16(offset + 2);
      // Start-of-frame markers (not DHT 0xC4, JPG 0xC8, DAC 0xCC).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
      }
      offset += 2 + length;
    }
  }
  return null;
}
