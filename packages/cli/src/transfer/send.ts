/**
 * Sending a bundle: the chunked upload (src/api/contract/uploads.ts), then `importClaudeTransfer` on the project, then
 * optionally `continueFromClaude` (the endpoints are named in src/api/contract/claude-transfer.ts; the engine adds
 * them in server/features/claude-transfer). A server without them answers "update it" rather than a bare 404: the
 * method is looked up on the client at run time, so a client built before the engine had them says so too.
 */
import type {
  ClaudeTransfer,
  ContinueFromClaudeResult,
  ImportClaudeTransferRequest,
} from '../../../../src/api/contract/index.ts';
import type { SdkClient } from '../../../sdk/src/index.ts';
import { say } from '../copy.ts';
import { CliError, EXIT } from '../exit.ts';

export const BUNDLE_MIME = 'application/zip';

/** The transfer's endpoints as generated methods (path parameters first, then the body: `pnpm new:endpoint`). */
export interface TransferEndpoints {
  importClaudeTransfer(projectId: string, body: ImportClaudeTransferRequest): Promise<ClaudeTransfer>;
  getClaudeTransfer(projectId: string, id: string): Promise<ClaudeTransfer>;
  continueFromClaude(projectId: string, id: string): Promise<ContinueFromClaudeResult>;
}

/** An import is applied in the background: how often, and how long, the CLI waits for it to settle. */
export const APPLY_POLL_MS = 1_000;
export const APPLY_WAIT_MS = 15 * 60_000;
const SETTLED: ReadonlySet<ClaudeTransfer['status']> = new Set(['done', 'partial', 'failed']);

/** Where a bundle goes: an SDK client in the CLI, a fake in the tests. */
export interface TransferTarget {
  readonly server: string;
  upload(zip: Buffer, name: string): Promise<string>;
  readonly endpoints: Partial<TransferEndpoints>;
}

export function clientTarget(client: SdkClient, server: string): TransferTarget {
  // The generated client is an object of methods by endpoint name; the transfer's appear once the engine has them.
  const methods = client.api as unknown as Readonly<Record<string, unknown>>;
  const pick = <K extends keyof TransferEndpoints>(name: K): TransferEndpoints[K] | undefined => {
    const method = methods[name];
    return typeof method === 'function' ? (method as TransferEndpoints[K]) : undefined;
  };
  const importMethod = pick('importClaudeTransfer');
  const getMethod = pick('getClaudeTransfer');
  const continueMethod = pick('continueFromClaude');
  return {
    server,
    async upload(zip, name) {
      const outcome = await client.upload(new Blob([new Uint8Array(zip)], { type: BUNDLE_MIME }), name, BUNDLE_MIME);
      if (outcome.kind === 'completed') return outcome.attachment.id;
      const message = outcome.kind === 'error' ? outcome.error.message : 'cancelled';
      throw new CliError(EXIT.failed, say('transfer.uploadFailed', { message }));
    },
    endpoints: {
      ...(importMethod === undefined ? {} : { importClaudeTransfer: importMethod }),
      ...(getMethod === undefined ? {} : { getClaudeTransfer: getMethod }),
      ...(continueMethod === undefined ? {} : { continueFromClaude: continueMethod }),
    },
  };
}

export interface SendRequest {
  readonly projectId: string;
  readonly zip: Buffer;
  readonly fileName: string;
  readonly request: Omit<ImportClaudeTransferRequest, 'uploadId'>;
  readonly continueSession: boolean;
  /** Test seam: the wait between polls. */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly waitMs?: number;
}

export interface SendResult {
  readonly transfer: ClaudeTransfer;
  readonly continued: ContinueFromClaudeResult | null;
}

export async function sendBundle(target: TransferTarget, send: SendRequest): Promise<SendResult> {
  const importTransfer = target.endpoints.importClaudeTransfer;
  if (importTransfer === undefined)
    throw new CliError(EXIT.failed, say('transfer.noEndpoint', { server: target.server }));
  const uploadId = await target.upload(send.zip, send.fileName);
  let transfer = await importTransfer(send.projectId, { uploadId, ...send.request });
  // The apply runs on the engine; wait for it to settle (a loop on its status, bounded) before continuing from it.
  const get = target.endpoints.getClaudeTransfer;
  const sleep = send.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const deadline = Date.now() + (send.waitMs ?? APPLY_WAIT_MS);
  while (get !== undefined && !SETTLED.has(transfer.status) && Date.now() < deadline) {
    await sleep(APPLY_POLL_MS);
    transfer = await get(send.projectId, transfer.id);
  }
  if (!send.continueSession || transfer.status === 'failed') return { transfer, continued: null };
  const continueFrom = target.endpoints.continueFromClaude;
  if (continueFrom === undefined)
    throw new CliError(EXIT.failed, say('transfer.noEndpoint', { server: target.server }));
  return { transfer, continued: await continueFrom(send.projectId, transfer.id) };
}
