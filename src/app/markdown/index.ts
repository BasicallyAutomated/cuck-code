/**
 * Factory surface for the markdown pipeline (owned by slice S3; signatures are frozen, additions only).
 *
 *  - createMarkdownClient: markdown.worker behind a managed RPC client (see ./client.ts, ./core.ts).
 *  - createInProcessMarkdownClient: the same engine on the calling thread (unit tests; ./inProcess.ts).
 *  - MarkdownBlocks: renders a RenderedMessage (message rows use it).
 *  - MarkdownImageContext / MarkdownUiStateContext: what rendered markdown needs from where it is mounted.
 */
import type { MarkdownClient, RowKey } from './api.ts';
import type { DeltaPortMessage, MarkdownStrings } from '../../workers/markdown/protocol.ts';
import type { WorkerLike } from '../../workers/rpc/managed.ts';
import { createWorkerMarkdownClient } from './client.ts';
import { createInProcessClient } from './inProcess.ts';

export type * from './api.ts';
export { textDocKey } from '../../workers/markdown/protocol.ts';
export { MarkdownBlocks, type MarkdownBlocksProps } from './MarkdownBlocks.tsx';
export { MarkdownPreview, PREVIEW_DEBOUNCE_MS, type MarkdownPreviewProps } from './MarkdownPreview.tsx';
export {
  DEFAULT_ROW_BOUNDS,
  MarkdownCitationsContext,
  MarkdownMentionsContext,
  MarkdownImageContext,
  MarkdownRowBoundsContext,
  MarkdownUiStateContext,
  type MarkdownImageSource,
  type MarkdownRowBounds,
  type MarkdownUiState,
} from './context.ts';

export interface MarkdownClientOptions {
  readonly strings: MarkdownStrings;
  readonly catalogHash: string;
  /** Receives stream deltas from api.worker (transferred to markdown.worker). */
  readonly deltaPort: MessagePort;
  /**
   * Optional (added after the contract froze): a fresh delta port whenever the one handed to
   * markdown.worker died with it — after a respawn (watchdog timeout, crash), or to show streaming text on
   * the main thread once the circuit breaker opens. The other end must reach the stream producer
   * (api.worker), which then RE-OPENS every active stream in full on it (`stream.open` with the text so
   * far, then appends as usual). Return undefined when no port can be made. Without this option, streams
   * that were live keep what they had shown and streams opened later show no text until their completed
   * message is passed to `renderMessages` (or `closeStream`).
   */
  readonly requestDeltaPort?: () => MessagePort | undefined;
  /** Test hook (added after the contract froze): spawns the worker (default: the real markdown.worker). */
  readonly spawn?: () => WorkerLike;
}

/** Spawns markdown.worker (from the main thread). */
export function createMarkdownClient(options: MarkdownClientOptions): MarkdownClient {
  return createWorkerMarkdownClient(options);
}

export interface InProcessMarkdownClient extends MarkdownClient {
  /** Feed what api.worker would post on the delta port (queued until the lazily loaded engine is ready). */
  acceptDelta(message: DeltaPortMessage): void;
  /** See MarkdownClient.closeStream (always present here). */
  closeStream(key: RowKey, content?: string): void;
  /** Publishes pending stream patches now instead of at the next ~16 ms coalescing tick. */
  flush(): void;
}

/**
 * Same pipeline, run in-process (unit tests). The engine loads lazily (see ./inProcess.ts): `ready`
 * resolves once it has; from then on patches are published synchronously at `flush`.
 */
export function createInProcessMarkdownClient(
  options: Omit<MarkdownClientOptions, 'deltaPort' | 'spawn'>,
): InProcessMarkdownClient {
  return createInProcessClient(options);
}
