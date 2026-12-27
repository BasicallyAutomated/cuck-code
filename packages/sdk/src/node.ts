/**
 * Node-only helpers: sending a file over the app link one piece at a time.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import {
  linkBase64url,
  sendLinkPieces,
  type AppLinkClient,
  type AppLinkTransferOpen,
  type LinkPieceSource,
} from './hub/app-link/index.ts';

/** A file on disk as a transfer source: read one piece at a time, its SHA-256 streamed first (never whole in memory). */
export function fileTransferSource(file: string): LinkPieceSource {
  let size: number | null = null;
  let scratch: Buffer | null = null;
  return {
    get size() {
      if (size === null) throw new Error('fileTransferSource: digest() or sendFileTransfer() first');
      return size;
    },
    async digest() {
      size = (await stat(file)).size;
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
      return linkBase64url.encode(new Uint8Array(hash.digest()));
    },
    async read(start, end) {
      const length = end - start;
      if (scratch === null || scratch.length < length) scratch = Buffer.allocUnsafe(length);
      const buffer = scratch;
      const handle = await open(file, 'r');
      try {
        let read = 0;
        while (read < length) {
          const { bytesRead } = await handle.read(buffer, read, length - read, start + read);
          if (bytesRead === 0) throw new Error('the file to send got shorter while it was sent');
          read += bytesRead;
        }
      } finally {
        await handle.close();
      }
      return buffer.subarray(0, length);
    },
  };
}

export interface FileTransfer {
  readonly transferId: string;
  readonly purpose: AppLinkTransferOpen['purpose'];
  readonly name: string;
  /** The file to send (it must not change while it is sent). */
  readonly file: string;
  readonly pieceBytes?: number;
  readonly onProgress?: (held: number, total: number) => void;
}

/** SHA-256 of a file, base64url, read as a stream. */
export const digestFile = (file: string): Promise<string> => fileTransferSource(file).digest();

/** Sends a FILE on disk as one chunked transfer, one piece in memory at a time, resuming what the hub holds. */
export function sendFileTransfer(
  client: AppLinkClient,
  input: FileTransfer,
): Promise<{ readonly sha256: string; readonly sent: number; readonly size: number }> {
  return sendLinkPieces(client, {
    transferId: input.transferId,
    purpose: input.purpose,
    name: input.name,
    source: fileTransferSource(input.file),
    ...(input.pieceBytes === undefined ? {} : { pieceBytes: input.pieceBytes }),
    ...(input.onProgress === undefined ? {} : { onProgress: input.onProgress }),
  });
}
