/**
 * The local-disk adapter: objects are files under one directory (`<root>/<key>`), multipart writes keep their parts
 * in `<root>/.multipart/<id>/` until complete joins them (into a temporary file, renamed into place, so a reader
 * never sees half an object). Fine for one server or a shared volume; use S3 for several servers.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { assertKey, StorageNotFound, type ObjectStorage, type StoredPart } from './storage.ts';

const MULTIPART = '.multipart';

export class LocalStorage implements ObjectStorage {
  readonly driver = 'local' as const;
  readonly #root: string;

  constructor(root: string) {
    this.#root = resolve(root);
  }

  #path(key: string): string {
    assertKey(key);
    return join(this.#root, key);
  }

  #partsDir(multipartId: string): string {
    if (!/^[0-9a-f-]{36}$/.test(multipartId)) throw new Error('storage: bad multipart id');
    return join(this.#root, MULTIPART, multipartId);
  }

  async startMultipart(key: string): Promise<string> {
    assertKey(key);
    const id = randomUUID();
    await mkdir(this.#partsDir(id), { recursive: true });
    return id;
  }

  async putPart(key: string, multipartId: string, partNumber: number, bytes: Uint8Array): Promise<StoredPart> {
    assertKey(key);
    const dir = this.#partsDir(multipartId);
    const file = join(dir, String(partNumber).padStart(6, '0'));
    await writeFile(`${file}.tmp`, bytes);
    await rename(`${file}.tmp`, file);
    return { partNumber, etag: createHash('sha256').update(bytes).digest('hex') };
  }

  async completeMultipart(key: string, multipartId: string, parts: readonly StoredPart[]): Promise<void> {
    const target = this.#path(key);
    const dir = this.#partsDir(multipartId);
    await mkdir(dirname(target), { recursive: true });
    const temporary = `${target}.${randomUUID()}.tmp`;
    const out = createWriteStream(temporary);
    try {
      for (const part of [...parts].sort((a, b) => a.partNumber - b.partNumber)) {
        await pipeline(createReadStream(join(dir, String(part.partNumber).padStart(6, '0'))), out, { end: false });
      }
      await new Promise<void>((done, fail) => {
        out.end((error?: Error | null) => {
          if (error) fail(error);
          else done();
        });
      });
      await rename(temporary, target);
    } catch (error) {
      out.destroy();
      await rm(temporary, { force: true });
      throw error;
    }
    await rm(dir, { recursive: true, force: true });
  }

  async abortMultipart(_key: string, multipartId: string): Promise<void> {
    await rm(this.#partsDir(multipartId), { recursive: true, force: true });
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const target = this.#path(key);
    await mkdir(dirname(target), { recursive: true });
    const temporary = `${target}.${randomUUID()}.tmp`;
    await writeFile(temporary, bytes);
    await rename(temporary, target);
  }

  async get(key: string): Promise<Readable> {
    const path = this.#path(key);
    try {
      await stat(path);
    } catch {
      throw new StorageNotFound(key);
    }
    return createReadStream(path);
  }

  async head(key: string, length: number): Promise<Uint8Array> {
    let handle;
    try {
      handle = await open(this.#path(key), 'r');
    } catch {
      throw new StorageNotFound(key);
    }
    try {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  async delete(key: string): Promise<void> {
    await rm(this.#path(key), { force: true });
  }
}
