/**
 * Object storage: where uploaded bytes live. One interface, two adapters, picked by STORAGE_DRIVER:
 *
 *  - `local` (./local.ts): a directory (STORAGE_LOCAL_DIR). One server, or a shared volume.
 *  - `s3` (./s3.ts): any S3-compatible API — AWS S3, Cloudflare R2, Backblaze B2, SeaweedFS (docker-compose
 *    `--profile storage`), Garage… Signed with SigV4 (aws4fetch, MIT). MinIO is AGPL: not bundled, not needed.
 *
 * Writes are MULTIPART, which is what the chunked upload protocol is (docs/api-contract.md › Uploads): start, put
 * numbered parts (a retried part replaces itself), complete (the parts become one object, in order) or abort. Keys
 * are server-made (`<orgId>/<attachmentId>`), never user text.
 *
 * Add an adapter (GCS, Azure Blob): implement ObjectStorage, add a case to `createStorage`, a driver value to
 * STORAGE_DRIVER in core/config.ts, and run server/core/storage/storage.test.ts against it.
 */
import type { Readable } from 'node:stream';
import type { ServerConfig } from '../config.ts';
import { LocalStorage } from './local.ts';
import { S3Storage } from './s3.ts';

export interface StoredPart {
  readonly partNumber: number;
  /** The store's tag for the part (S3's ETag), handed back on complete. */
  readonly etag: string;
}

export interface ObjectStorage {
  readonly driver: 'local' | 's3';
  /** Starts a multipart write of `key`; answers its id. */
  startMultipart(key: string, mimeType: string): Promise<string>;
  /** Stores part `partNumber` (1-based); putting the same number again replaces it. */
  putPart(key: string, multipartId: string, partNumber: number, bytes: Uint8Array): Promise<StoredPart>;
  /** Joins the parts, in order, into the object `key`. */
  completeMultipart(key: string, multipartId: string, parts: readonly StoredPart[]): Promise<void>;
  /** Drops a multipart write and its parts (idempotent). */
  abortMultipart(key: string, multipartId: string): Promise<void>;
  /** Writes a whole object (small ones: seeds, an empty file). */
  put(key: string, bytes: Uint8Array, mimeType: string): Promise<void>;
  /** The object's bytes as a stream (throws StorageNotFound when absent). */
  get(key: string): Promise<Readable>;
  /** The first `length` bytes (an image's header: its size). */
  head(key: string, length: number): Promise<Uint8Array>;
  /** Deletes the object (idempotent). */
  delete(key: string): Promise<void>;
}

export class StorageNotFound extends Error {
  constructor(key: string) {
    super(`storage: no object ${key}`);
    this.name = 'StorageNotFound';
  }
}

export function createStorage(config: ServerConfig): ObjectStorage {
  if (config.STORAGE_DRIVER === 's3') {
    return new S3Storage({
      endpoint: config.S3_ENDPOINT ?? '',
      region: config.S3_REGION,
      bucket: config.S3_BUCKET ?? '',
      accessKeyId: config.S3_ACCESS_KEY_ID ?? '',
      secretAccessKey: config.S3_SECRET_ACCESS_KEY ?? '',
      forcePathStyle: config.S3_FORCE_PATH_STYLE,
    });
  }
  return new LocalStorage(config.STORAGE_LOCAL_DIR);
}

/** Storage keys are server-made: letters, digits, `-`, `_`, `.` and `/` between segments, never `..`. */
export function assertKey(key: string): void {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/.test(key) || key.includes('..')) {
    throw new Error(`storage: refused key ${JSON.stringify(key)}`);
  }
}
