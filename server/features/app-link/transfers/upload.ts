/**
 * The upload side of a big move (P.9): a FILE on disk sent up as one 2.0 chunked transfer, pieces of at most 8 MiB,
 * resuming what the hub already holds. The sending itself is the SDK's (`sendFileTransfer`, `@cuckcode/sdk/node`: one
 * piece in memory at a time, whatever the size); this wrapper keeps the proof's one mutant, the whole file read into
 * memory first (what every publish did before cc270), as a replaceable rule.
 */
import { readFile, stat } from 'node:fs/promises';
import { sendLinkTransfer, type AppLinkClient } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import { digestFile, sendFileTransfer as sendFile, type FileTransfer } from '../../../../packages/sdk/src/node.ts';
import { transferSeams } from './seams.ts';

export { digestFile, type FileTransfer };

/** Sends `input.file` as one transfer; answers its SHA-256 and how many pieces went up this time. */
export async function sendFileTransfer(
  client: AppLinkClient,
  input: FileTransfer,
): Promise<{ readonly sha256: string; readonly sent: number; readonly size: number }> {
  if (!transferSeams.bufferWholeZip()) return sendFile(client, input);
  const { size } = await stat(input.file);
  const whole = await sendLinkTransfer(client, {
    transferId: input.transferId,
    purpose: input.purpose,
    name: input.name,
    bytes: new Uint8Array(await readFile(input.file)),
    ...(input.pieceBytes === undefined ? {} : { pieceBytes: input.pieceBytes }),
    ...(input.onProgress === undefined ? {} : { onProgress: input.onProgress }),
  });
  return { ...whole, size };
}
