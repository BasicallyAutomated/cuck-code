/**
 * The S3 adapter: the handful of S3 REST calls uploads need (multipart create / upload part / complete / abort, put,
 * get, ranged get, delete), signed with SigV4 by aws4fetch (MIT, no dependencies). Works with AWS and with
 * S3-compatible stores; most of those want path-style addressing (S3_FORCE_PATH_STYLE, the default).
 *
 * The bucket stays private: clients never get S3 URLs. Downloads go through the server's signed links, which stream
 * from here (the uploads module).
 */
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { AwsClient } from 'aws4fetch';
import { assertKey, StorageNotFound, type ObjectStorage, type StoredPart } from './storage.ts';

export interface S3Options {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly forcePathStyle: boolean;
}

export class S3Error extends Error {
  readonly status: number;

  constructor(operation: string, status: number, body: string) {
    // The S3 error code only (never the request's URL: it names the bucket and key).
    const code = /<Code>([^<]+)<\/Code>/.exec(body)?.[1] ?? 'unknown';
    super(`s3 ${operation}: ${String(status)} ${code}`);
    this.name = 'S3Error';
    this.status = status;
  }
}

const xmlEscape = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export class S3Storage implements ObjectStorage {
  readonly driver = 's3' as const;
  readonly #client: AwsClient;
  readonly #options: S3Options;

  constructor(options: S3Options) {
    this.#options = options;
    this.#client = new AwsClient({
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
      service: 's3',
      region: options.region,
      retries: 2,
    });
  }

  #url(key: string, query: Readonly<Record<string, string>> = {}): URL {
    assertKey(key);
    const base = new URL(this.#options.endpoint);
    const path = key.split('/').map(encodeURIComponent).join('/');
    const url = this.#options.forcePathStyle
      ? new URL(`${base.pathname.replace(/\/$/, '')}/${encodeURIComponent(this.#options.bucket)}/${path}`, base)
      : new URL(`/${path}`, `${base.protocol}//${this.#options.bucket}.${base.host}`);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    return url;
  }

  async #send(operation: string, url: URL, init: RequestInit): Promise<Response> {
    const response = await this.#client.fetch(url.toString(), init);
    if (!response.ok) throw new S3Error(operation, response.status, await response.text().catch(() => ''));
    return response;
  }

  async startMultipart(key: string, mimeType: string): Promise<string> {
    const response = await this.#send('create-multipart', this.#url(key, { uploads: '' }), {
      method: 'POST',
      headers: { 'content-type': mimeType },
    });
    const id = /<UploadId>([^<]+)<\/UploadId>/.exec(await response.text())?.[1];
    if (id === undefined) throw new Error('s3 create-multipart: no UploadId in the answer');
    return id;
  }

  async putPart(key: string, multipartId: string, partNumber: number, bytes: Uint8Array): Promise<StoredPart> {
    const response = await this.#send(
      'upload-part',
      this.#url(key, { partNumber: String(partNumber), uploadId: multipartId }),
      { method: 'PUT', body: bytes as Uint8Array<ArrayBuffer> },
    );
    const etag = response.headers.get('etag');
    if (etag === null) throw new Error('s3 upload-part: no ETag in the answer');
    return { partNumber, etag };
  }

  async completeMultipart(key: string, multipartId: string, parts: readonly StoredPart[]): Promise<void> {
    const body = `<CompleteMultipartUpload>${[...parts]
      .sort((a, b) => a.partNumber - b.partNumber)
      .map(
        (part) =>
          `<Part><PartNumber>${String(part.partNumber)}</PartNumber><ETag>${xmlEscape(part.etag)}</ETag></Part>`,
      )
      .join('')}</CompleteMultipartUpload>`;
    const response = await this.#send('complete-multipart', this.#url(key, { uploadId: multipartId }), {
      method: 'POST',
      headers: { 'content-type': 'application/xml' },
      body,
    });
    // S3 may answer 200 and put the failure in the body.
    const text = await response.text();
    if (text.includes('<Error>')) throw new S3Error('complete-multipart', 200, text);
  }

  async abortMultipart(key: string, multipartId: string): Promise<void> {
    try {
      await this.#send('abort-multipart', this.#url(key, { uploadId: multipartId }), { method: 'DELETE' });
    } catch (error) {
      if (!(error instanceof S3Error && error.status === 404)) throw error;
    }
  }

  async put(key: string, bytes: Uint8Array, mimeType: string): Promise<void> {
    await this.#send('put', this.#url(key), {
      method: 'PUT',
      headers: { 'content-type': mimeType },
      body: bytes as Uint8Array<ArrayBuffer>,
    });
  }

  async get(key: string): Promise<Readable> {
    const response = await this.#client.fetch(this.#url(key).toString(), { method: 'GET' });
    if (response.status === 404) throw new StorageNotFound(key);
    if (!response.ok || response.body === null) {
      throw new S3Error('get', response.status, await response.text().catch(() => ''));
    }
    return Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>);
  }

  async head(key: string, length: number): Promise<Uint8Array> {
    const response = await this.#client.fetch(this.#url(key).toString(), {
      method: 'GET',
      headers: { range: `bytes=0-${String(Math.max(0, length - 1))}` },
    });
    if (response.status === 404) throw new StorageNotFound(key);
    // 416: an empty object has no byte 0.
    if (response.status === 416) return new Uint8Array();
    if (!response.ok) throw new S3Error('get-range', response.status, await response.text().catch(() => ''));
    return new Uint8Array(await response.arrayBuffer()).subarray(0, length);
  }

  async delete(key: string): Promise<void> {
    try {
      await this.#send('delete', this.#url(key), { method: 'DELETE' });
    } catch (error) {
      if (!(error instanceof S3Error && error.status === 404)) throw error;
    }
  }
}
