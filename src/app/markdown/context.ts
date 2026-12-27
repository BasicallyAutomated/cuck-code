/**
 * React contexts used inside rendered markdown (component-free module, so Fast Refresh boundaries stay
 * clean). Rendered markdown is a cached element tree shared by every mount of a row, so anything that
 * depends on WHERE it is mounted (the row, the API client, per-row UI state) comes from context, never
 * from props baked in at conversion time.
 */
import { createContext, use, useCallback } from 'react';
import type { ApiClient } from '../../api/client.ts';
import type { CopyText } from '../../copy/index.ts';
import type { CitationSource } from '@cuckcode/ui';
import type { RowKey } from './api.ts';

/**
 * The image source for "Load image" (ApiClient.fetchImage → the backend media proxy → a blob). Provide
 * the app's ApiClient: `<MarkdownImageContext value={api}>`. Without it, images stay placeholders.
 */
export type MarkdownImageSource = Pick<ApiClient, 'fetchImage'>;
export const MarkdownImageContext = createContext<MarkdownImageSource | null>(null);

/**
 * Per-row UI state that must survive virtualization unmounts (the timeline's RowUiStore): code blocks'
 * "Show more" steps and whether the user loaded an image. Keyed by row key + slot (`code:…`, `image:…`).
 * Without a provider the state is component-local (reset on remount).
 */
export interface MarkdownUiState {
  get(rowKey: RowKey, slot: string): number | undefined;
  set(rowKey: RowKey, slot: string, value: number): void;
}
export const MarkdownUiStateContext = createContext<MarkdownUiState | null>(null);

/**
 * The sources of the message being rendered, in order: a citation marker "[n]" in its text (marked by the worker
 * when citations are on) shows as a CitationChip for source n. Without a provider, or without a source n, the
 * marker is the plain text "[n]".
 */
export const MarkdownCitationsContext = createContext<readonly CitationSource[]>([]);

/**
 * The handles of the conversation's participants (lowercase, as `handleOf` makes them): an "@handle" in a message
 * (marked by the worker when mentions are on) is highlighted when it names one of them, and stays plain text
 * otherwise. Without a provider nothing is highlighted.
 */
export const MarkdownMentionsContext = createContext<ReadonlySet<string> | null>(null);

/** Where a block is mounted: provided by MarkdownBlocks around every block. */
export interface BlockLocation {
  readonly rowKey: RowKey;
  readonly ordinal: number;
}
export const BlockContext = createContext<BlockLocation | null>(null);

/**
 * Persisted UI value for `slot` of the current block, or `undefined` (with no setter) when no
 * MarkdownUiState is provided. Slots are block-scoped: `${ordinal}:${slot}`.
 */
export function useBlockUiState(slot: string): readonly [number | undefined, ((value: number) => void) | undefined] {
  const store = use(MarkdownUiStateContext);
  const location = use(BlockContext);
  const key = location ? `${String(location.ordinal)}:${slot}` : undefined;
  const set = useCallback(
    (value: number) => {
      if (store && location && key !== undefined) store.set(location.rowKey, key, value);
    },
    [store, location, key],
  );
  if (!store || !location || key === undefined) return [undefined, undefined];
  return [store.get(location.rowKey, key), set];
}

/**
 * Per-row bounds (the plan's "very long messages collapse after N blocks" and per-row element budget): a
 * FINISHED message longer than either limit shows its first blocks and a disclosure button (Pressable-based
 * Button, `aria-expanded`) that reveals the rest; the choice is kept in MarkdownUiState (slot `row:expanded`)
 * so it survives virtualization. A message that streamed past a limit stays expanded (nothing the reader was
 * reading disappears when the reply ends). The host provides the limits and the button's copy:
 * `<MarkdownRowBoundsContext value={{ ...DEFAULT_ROW_BOUNDS, showAll, showLess }}>`. Without a provider rows
 * render in full.
 */
export interface MarkdownRowBounds {
  /** A collapsed message shows at most this many blocks. */
  readonly maxBlocks: number;
  /** ...and at most this many converted hast nodes (≈ DOM nodes): the per-row element budget. */
  readonly maxNodes: number;
  /** Visible text and accessible name of the disclosure button, collapsed and expanded. */
  readonly showAll: CopyText;
  readonly showLess: CopyText;
}
export const MarkdownRowBoundsContext = createContext<MarkdownRowBounds | null>(null);

/** Limits that keep one row's DOM a few screens tall at most (a 100 KB reply would otherwise mount whole). */
export const DEFAULT_ROW_BOUNDS = { maxBlocks: 40, maxNodes: 2_500 } as const satisfies Pick<
  MarkdownRowBounds,
  'maxBlocks' | 'maxNodes'
>;
