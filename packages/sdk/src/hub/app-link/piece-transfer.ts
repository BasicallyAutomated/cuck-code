/**
 * A chunked transfer whose bytes are NOT all in memory (hub API 2.0): the content sits behind a `LinkPieceSource` (a
 * file on disk, in Node: `sendFileTransfer` in `@cuckcode/sdk/node`) and is read one piece at a time, so what the sender
 * holds is one piece whatever the size. `sendLinkTransfer` (./client.ts) takes the bytes whole and stays for what is
 * small anyway. Resumes what the hub already holds.
 */
import type { AppLinkClient } from './client.ts';
import { planTransfer } from './client.ts';
import type { AppLinkTransferOpen } from './wire.ts';

export interface LinkPieceSource {
  readonly size: number;
  /** SHA-256 of the whole content, base64url (the hub checks it at completion). */
  digest(): Promise<string>;
  /** The bytes `[start, end)`; the caller does not keep the returned view past the next call. */
  read(start: number, end: number): Promise<Uint8Array>;
}

export interface LinkPieceTransfer {
  readonly transferId: string;
  readonly purpose: AppLinkTransferOpen['purpose'];
  readonly name: string;
  readonly source: LinkPieceSource;
  readonly pieceBytes?: number;
  /** Called with the pieces the hub holds so far, of the total, before the first and after each one. */
  readonly onProgress?: (held: number, total: number) => void;
}

/** Sends `input.source` as one transfer; answers its SHA-256, how many pieces went up this time and its size. */
export async function sendLinkPieces(
  client: AppLinkClient,
  input: LinkPieceTransfer,
): Promise<{ readonly sha256: string; readonly sent: number; readonly size: number }> {
  const sha256 = await input.source.digest();
  const { size } = input.source;
  const plan = planTransfer(size, input.pieceBytes);
  const state = await client.openTransfer({
    transferId: input.transferId,
    purpose: input.purpose,
    name: input.name,
    size,
    sha256,
    pieceBytes: plan.pieceBytes,
    pieces: plan.pieces,
  });
  const have = new Set(state.have);
  let sent = 0;
  let held = have.size;
  input.onProgress?.(held, plan.pieces);
  for (let index = 0; index < plan.pieces; index += 1) {
    if (have.has(index)) continue;
    const { start, end } = plan.range(index);
    await client.putPiece(input.transferId, index, await input.source.read(start, end));
    sent += 1;
    held += 1;
    input.onProgress?.(held, plan.pieces);
  }
  await client.completeTransfer({ transferId: input.transferId, sha256, size });
  return { sha256, sent, size };
}
