/**
 * The app's client for a hub's app-link routes (hub API 2.0): pair, the handshake, the stream down, signed batches
 * up, chunked transfers and unlink. Plain `fetch` (a test passes one); every call but `pair` is signed with the
 * device key through an `AppLinkSigner`, which never hands the private key out.
 *
 *   const key = await generateAppLinkKey();
 *   const hub = createAppLinkClient({ hubUrl: 'https://hub.example/api/plugins/acme' });
 *   const paired = await hub.pair({ code, key, app, capabilities });
 *   const linked = createAppLinkClient({ hubUrl, signer: signerFromKey(paired.installId, key.privateKey) });
 *   await linked.handshake({ app, capabilities });
 *   await linked.stream({ signal, onFrame });           // resolves when the stream ends; reconnecting is the caller's
 *   await linked.postBatch({ seq, sentAt, items });
 */
import type {
  AppLinkJobLinked,
  AppLinkJobLinkRequest,
  AppLinkJobOfAnswer,
  AppLinkJobsAnswer,
  AppLinkJobsRequest,
  AppLinkJobUnlinked,
  AppLinkJobFilePlaced,
  AppLinkJobFileRequest,
  AppLinkMemoryReadAnswer,
  AppLinkMemoryReadRequest,
} from './hub-reads.ts';
import { hubJobOfAnswer, hubJobsOf } from './hub-reads.ts';
import { parseAppLinkWorkDoneAnswer, type AppLinkWorkDone, type AppLinkWorkDoneAnswer } from './work.ts';
import {
  APP_LINK_HUB_TOOLS_PATHS,
  type AppLinkHubApprovalsAnswer,
  type AppLinkHubApprovalState,
  type AppLinkHubDecideRequest,
  type AppLinkHubToolCallAnswer,
  type AppLinkHubToolCallRequest,
  type AppLinkHubToolsListAnswer,
  type AppLinkHubToolsListRequest,
} from './hub-tools.ts';
import { parseHubApprovals, parseHubApprovalState, parseHubToolCall, parseHubToolsList } from './hub-tools-parse.ts';
import { appLinkCompatibility } from './version.ts';
import {
  APP_LINK_HUB_CREDENTIALS_PATHS,
  parseHubCredentialReveal,
  parseHubCredentialsList,
  type AppLinkHubCredentialRevealAnswer,
  type AppLinkHubCredentialRevealRequest,
  type AppLinkHubCredentialsListAnswer,
} from './hub-credentials.ts';
import {
  bodyBytes,
  linkBase64url,
  linkPairingPayload,
  signLinkRequest,
  signWithLinkKey,
  type AppLinkKeyPair,
  type AppLinkSigner,
} from './signing.ts';
import {
  APP_LINK_MAX_PIECE_BYTES,
  APP_LINK_PATHS,
  type AppLinkAppInfo,
  type AppLinkBatch,
  type AppLinkBatchReceipt,
  type AppLinkCapability,
  type AppLinkDownFrame,
  type AppLinkHandshakeRequest,
  type AppLinkHandshakeResult,
  type AppLinkPairResult,
  type AppLinkTransferDone,
  type AppLinkTransferOpen,
  type AppLinkTransferState,
} from './wire.ts';

/** A refused or failed call: the hub's error code (`unauthorized`, `out-of-order`, `incompatible`…). */
export class AppLinkError extends Error {
  readonly status: number;
  readonly code: string;
  /** The refusal's whole `error` object (an out-of-order one carries `lastSeq`). */
  readonly detail: Readonly<Record<string, unknown>>;

  constructor(status: number, code: string, message: string, detail: Readonly<Record<string, unknown>> = {}) {
    super(message);
    this.name = 'AppLinkError';
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

function errorOf(status: number, body: unknown): AppLinkError {
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const error: unknown = body.error;
    if (typeof error === 'object' && error !== null && 'code' in error) {
      const detail = error as Record<string, unknown>;
      return new AppLinkError(
        status,
        String(detail['code']),
        typeof detail['message'] === 'string' ? detail['message'] : '',
        detail,
      );
    }
  }
  return new AppLinkError(status, 'unknown', `the hub answered ${String(status)}`);
}

/** Refuses a hub whose API is another major (a 1.x hub) before anything else is used. */
export function assertHubCompatible(apiVersion: unknown): void {
  const verdict = appLinkCompatibility(apiVersion);
  if (!verdict.ok) {
    throw new AppLinkError(
      409,
      'incompatible',
      `the hub speaks app-link API ${verdict.theirs || '?'} (${verdict.reason})`,
    );
  }
}

export interface AppLinkClientOptions {
  /** The hub's plugin base URL (APP_LINK_PATHS are appended). */
  readonly hubUrl: string;
  readonly signer?: AppLinkSigner;
  readonly fetch?: typeof fetch;
  /** Per call, the stream excepted (default 15 s). */
  readonly timeoutMs?: number;
  /** The clock signatures are stamped with. */
  readonly now?: () => number;
}

export interface AppLinkStreamOptions {
  readonly signal: AbortSignal;
  readonly onFrame: (frame: AppLinkDownFrame) => void | Promise<void>;
  /** Called once the hub answered 200 and the stream is open. */
  readonly onOpen?: () => void;
}

export interface AppLinkClient {
  pair(request: {
    readonly code: string;
    readonly key: AppLinkKeyPair;
    readonly app: AppLinkAppInfo;
    readonly capabilities: readonly AppLinkCapability[];
  }): Promise<AppLinkPairResult>;
  handshake(request: AppLinkHandshakeRequest): Promise<AppLinkHandshakeResult>;
  /** Opens the stream down and feeds its frames to `onFrame`; resolves when the hub ends it, rejects on failure. */
  stream(options: AppLinkStreamOptions): Promise<void>;
  postBatch(batch: AppLinkBatch): Promise<AppLinkBatchReceipt>;
  openTransfer(open: AppLinkTransferOpen): Promise<AppLinkTransferState>;
  putPiece(transferId: string, index: number, bytes: Uint8Array): Promise<void>;
  completeTransfer(done: AppLinkTransferDone): Promise<void>;
  unlink(): Promise<void>;
  /** 2.1 (P.17): the owner's AutoHUB notes for a query (the hub decides what they may see). */
  readMemory(request: AppLinkMemoryReadRequest, signal?: AbortSignal): Promise<AppLinkMemoryReadAnswer>;
  /** 2.1 (P.5): the Launch Site jobs the owner may link a project to. */
  listJobs(request: AppLinkJobsRequest): Promise<AppLinkJobsAnswer>;
  /** 2.1 (P.5): links one of this app's projects to a job (the hub's gates decide). */
  linkJob(request: AppLinkJobLinkRequest): Promise<AppLinkJobLinked>;
  /** 2.1 (P.5): the job a project belongs to, as the hub sees it. */
  jobOf(projectId: string): Promise<AppLinkJobOfAnswer>;
  /** 2.1 (P.5): the project leaves its job at the hub. */
  unlinkJob(projectId: string): Promise<AppLinkJobUnlinked>;
  /** 2.1 (P.5): a finished `file` transfer placed in the linked job's files (the hub's gates decide). */
  placeJobFile(request: AppLinkJobFileRequest): Promise<AppLinkJobFilePlaced>;
  /**
   * 2.1 (P.6, P.7): how a handed-off piece of work ended (./work.ts). An answer that is not one for this work throws
   * `AppLinkError` `invalid-answer` (the report stays unacknowledged and is sent again).
   */
  reportWorkDone(report: AppLinkWorkDone): Promise<AppLinkWorkDoneAnswer>;
  /** 2.3 (`hubTools`): the AutoHUB tools the owner may use (./hub-tools.ts). */
  listHubTools(request: AppLinkHubToolsListRequest, signal?: AbortSignal): Promise<AppLinkHubToolsListAnswer>;
  /** 2.3: one tool call. A read runs; a write PARKS a proposal (`pending`) and changes nothing. */
  callHubTool(request: AppLinkHubToolCallRequest, signal?: AbortSignal): Promise<AppLinkHubToolCallAnswer>;
  /** 2.3: the person's Approve / Reject of a parked proposal (only ever from the person's own press). */
  decideHubApproval(approvalId: string, request: AppLinkHubDecideRequest): Promise<AppLinkHubApprovalState>;
  /** 2.3: where these proposals stand (read only; never consumes an outcome). */
  hubApprovals(approvalIds: readonly string[]): Promise<AppLinkHubApprovalsAnswer>;
  /** 2.6 (`hubCredentials`): what the owner shared with this install (./hub-credentials.ts). Never a value. */
  listHubCredentials(signal?: AbortSignal): Promise<AppLinkHubCredentialsListAnswer>;
  /** 2.6: ONE credential's fields for one use. The caller holds them in memory for that call only. */
  revealHubCredential(
    request: AppLinkHubCredentialRevealRequest,
    signal?: AbortSignal,
  ): Promise<AppLinkHubCredentialRevealAnswer>;
}

/** Splits a text/event-stream into frames (`event:` names the type, `data:` holds the JSON). */
export function parseLinkEvents(chunk: string, carry: string): { frames: AppLinkDownFrame[]; carry: string } {
  const text = (carry + chunk).replace(/\r\n/g, '\n');
  const blocks = text.split('\n\n');
  const rest = blocks.pop() ?? '';
  const frames: AppLinkDownFrame[] = [];
  for (const block of blocks) {
    const data = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (data === '') continue; // a comment (`: keep-alive`) or an empty event
    try {
      const parsed: unknown = JSON.parse(data);
      if (typeof parsed === 'object' && parsed !== null && 'type' in parsed) frames.push(parsed as AppLinkDownFrame);
    } catch {
      // A malformed frame is skipped, never fatal: the heartbeat watchdog notices a stream that only sends those.
    }
  }
  return { frames, carry: rest };
}

export function createAppLinkClient(options: AppLinkClientOptions): AppLinkClient {
  const base = options.hubUrl.replace(/\/+$/, '');
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const now = options.now ?? (() => Date.now());

  const signer = (): AppLinkSigner => {
    if (options.signer === undefined) throw new AppLinkError(0, 'unauthorized', 'this link has no device key');
    return options.signer;
  };

  async function signedHeaders(method: string, path: string, body: string | Uint8Array | null) {
    return signLinkRequest(signer(), { method, path, body }, now());
  }

  async function answer<T>(response: Response): Promise<T> {
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text === '' ? null : JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (!response.ok) throw errorOf(response.status, parsed);
    return parsed as T;
  }

  async function call<T>(
    method: 'POST' | 'PUT',
    path: string,
    body: unknown,
    signed = true,
    signal?: AbortSignal,
  ): Promise<T> {
    const text = JSON.stringify(body);
    const headers: Record<string, string> = {
      accept: 'application/json',
      'content-type': 'application/json',
      ...(signed ? await signedHeaders(method, path, text) : {}),
    };
    const timeout = AbortSignal.timeout(timeoutMs);
    return answer<T>(
      await doFetch(`${base}${path}`, {
        method,
        headers,
        body: text,
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      }),
    );
  }

  const fill = (template: string, values: Readonly<Record<string, string>>) =>
    template.replace(/:(\w+)/g, (_match, name: string) => encodeURIComponent(values[name] ?? ''));

  return {
    async pair({ code, key, app, capabilities }) {
      const timestamp = now();
      const proof = await signWithLinkKey(key.privateKey, linkPairingPayload(code, key.publicKey, app.name, timestamp));
      const result = await call<AppLinkPairResult>(
        'POST',
        APP_LINK_PATHS.pair,
        { code, publicKey: key.publicKey, app, capabilities, timestamp, proof },
        false,
      );
      assertHubCompatible(result.hub.apiVersion);
      return result;
    },
    async handshake(request) {
      const result = await call<AppLinkHandshakeResult>('POST', APP_LINK_PATHS.handshake, request);
      assertHubCompatible(result.hub.apiVersion);
      return result;
    },
    async stream({ signal, onFrame, onOpen }) {
      const path = APP_LINK_PATHS.stream;
      const response = await doFetch(`${base}${path}`, {
        method: 'GET',
        headers: { accept: 'text/event-stream', ...(await signedHeaders('GET', path, null)) },
        signal,
      });
      if (!response.ok || response.body === null)
        throw errorOf(response.status, await response.json().catch(() => null));
      onOpen?.();
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let carry = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          const parsed = parseLinkEvents(value, carry);
          carry = parsed.carry;
          for (const frame of parsed.frames) await onFrame(frame);
        }
      } finally {
        reader.releaseLock();
      }
    },
    postBatch: (batch) => call<AppLinkBatchReceipt>('POST', APP_LINK_PATHS.batches, batch),
    openTransfer: (open) => call<AppLinkTransferState>('POST', APP_LINK_PATHS.transfers, open),
    async putPiece(transferId, index, bytes) {
      if (bytes.byteLength > APP_LINK_MAX_PIECE_BYTES) {
        throw new AppLinkError(413, 'too-large', `a piece is at most ${String(APP_LINK_MAX_PIECE_BYTES)} bytes`);
      }
      const path = fill(APP_LINK_PATHS.transferPiece, { transferId, index: String(index) });
      const body = bodyBytes(bytes);
      await answer<null>(
        await doFetch(`${base}${path}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/octet-stream', ...(await signedHeaders('PUT', path, body)) },
          body,
          signal: AbortSignal.timeout(timeoutMs),
        }),
      );
    },
    async completeTransfer(done) {
      await call<null>('POST', fill(APP_LINK_PATHS.transferComplete, { transferId: done.transferId }), done);
    },
    async unlink() {
      await call<null>('POST', APP_LINK_PATHS.unlink, { reason: 'person' });
    },
    async readMemory(request, signal) {
      const answer = await call<Partial<AppLinkMemoryReadAnswer> | null>(
        'POST',
        APP_LINK_PATHS.memoryRead,
        { query: request.query, ...(request.limit === undefined ? {} : { limit: request.limit }) },
        true,
        signal,
      );
      return {
        notes: Array.isArray(answer?.notes) ? answer.notes : [],
        searched: typeof answer?.searched === 'string' ? answer.searched : '',
      };
    },
    async listJobs(request) {
      const search = request.search?.trim().slice(0, 100);
      const answer = await call<unknown>(
        'POST',
        APP_LINK_PATHS.jobs,
        search === undefined || search === '' ? {} : { search },
      );
      return { jobs: hubJobsOf(answer) };
    },
    linkJob: (request) => call<AppLinkJobLinked>('POST', APP_LINK_PATHS.jobsLink, request),
    async jobOf(projectId) {
      return hubJobOfAnswer(await call<unknown>('POST', APP_LINK_PATHS.jobsOf, { projectId }));
    },
    unlinkJob: (projectId) => call<AppLinkJobUnlinked>('POST', APP_LINK_PATHS.jobsUnlink, { projectId }),
    placeJobFile: (request) => call<AppLinkJobFilePlaced>('POST', APP_LINK_PATHS.jobsFiles, request),
    async reportWorkDone(report) {
      const answered = parseAppLinkWorkDoneAnswer(
        await call<unknown>('POST', APP_LINK_PATHS.workDone, report),
        report.workId,
      );
      if (answered === null) throw new AppLinkError(502, 'invalid-answer', 'the hub did not answer for this work');
      return answered;
    },
    async listHubTools(request, signal) {
      return readAnswer(
        parseHubToolsList(await call<unknown>('POST', APP_LINK_HUB_TOOLS_PATHS.list, request, true, signal)),
      );
    },
    async callHubTool(request, signal) {
      return readAnswer(
        parseHubToolCall(await call<unknown>('POST', APP_LINK_HUB_TOOLS_PATHS.call, request, true, signal)),
      );
    },
    async decideHubApproval(approvalId, request) {
      const path = fill(APP_LINK_HUB_TOOLS_PATHS.decide, { approvalId });
      return readAnswer(parseHubApprovalState(await call<unknown>('POST', path, request)));
    },
    async hubApprovals(approvalIds) {
      return readAnswer(
        parseHubApprovals(await call<unknown>('POST', APP_LINK_HUB_TOOLS_PATHS.approvals, { approvalIds })),
      );
    },
    async listHubCredentials(signal) {
      return readAnswer(
        parseHubCredentialsList(await call<unknown>('POST', APP_LINK_HUB_CREDENTIALS_PATHS.list, {}, true, signal)),
      );
    },
    async revealHubCredential(request, signal) {
      return readAnswer(
        parseHubCredentialReveal(
          await call<unknown>('POST', APP_LINK_HUB_CREDENTIALS_PATHS.reveal, request, true, signal),
        ),
      );
    },
  };
}

/** An answer the 2.3 parsers could not read: the hub's error, never a guess. */
function readAnswer<T>(parsed: T | null): T {
  if (parsed === null) throw new AppLinkError(502, 'invalid-answer', 'the hub answered something this app cannot read');
  return parsed;
}

/** How a transfer of `size` bytes is cut (pieces of at most APP_LINK_MAX_PIECE_BYTES). */
export function planTransfer(size: number, pieceBytes: number = APP_LINK_MAX_PIECE_BYTES) {
  if (!Number.isSafeInteger(size) || size < 0) throw new RangeError('size must be a non-negative integer');
  const piece = Math.min(Math.max(1, Math.floor(pieceBytes)), APP_LINK_MAX_PIECE_BYTES);
  const pieces = Math.max(1, Math.ceil(size / piece));
  return {
    pieceBytes: piece,
    pieces,
    range: (index: number) => ({ start: index * piece, end: Math.min(size, (index + 1) * piece) }),
  };
}

/** Sends `bytes` as one transfer, resuming what the hub already holds. */
export async function sendLinkTransfer(
  client: AppLinkClient,
  input: {
    readonly transferId: string;
    readonly purpose: AppLinkTransferOpen['purpose'];
    readonly name: string;
    readonly bytes: Uint8Array;
    readonly pieceBytes?: number;
    /** Called with the pieces the hub holds so far, of the total, before the first and after each one. */
    readonly onProgress?: (held: number, total: number) => void;
  },
): Promise<{ readonly sha256: string; readonly sent: number }> {
  const sha256 = linkBase64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', bodyBytes(input.bytes))));
  const plan = planTransfer(input.bytes.byteLength, input.pieceBytes);
  const state = await client.openTransfer({
    transferId: input.transferId,
    purpose: input.purpose,
    name: input.name,
    size: input.bytes.byteLength,
    sha256,
    pieceBytes: plan.pieceBytes,
    pieces: plan.pieces,
  });
  let sent = 0;
  let held = state.have.length;
  input.onProgress?.(held, plan.pieces);
  for (let index = 0; index < plan.pieces; index += 1) {
    if (state.have.includes(index)) continue;
    const { start, end } = plan.range(index);
    await client.putPiece(input.transferId, index, input.bytes.subarray(start, end));
    sent += 1;
    held += 1;
    input.onProgress?.(held, plan.pieces);
  }
  await client.completeTransfer({ transferId: input.transferId, sha256, size: input.bytes.byteLength });
  return { sha256, sent };
}
