/**
 * Types shared by the markdown worker and the main-thread adapter (types only: importing this file never
 * pulls a parser into a bundle).
 *
 * Grouped blocks: a long top-level container streams as several blocks ("chunks") so that completed
 * parts are promoted, sent and converted once while the rest is still arriving:
 *  - every top-level fenced code block is a `code` group, chunked every FENCE_CHUNK_LINES lines;
 *  - a list or table of at least CONTAINER_CHUNK_CHARS is a `list` / `table` group, chunked by items/rows.
 * Each chunk is a normal HastBlock (own ordinal and hash) whose root carries `data.markdownGroup`; its
 * children are the container's CONTENT (code text, `li`s, table sections), and the renderer wraps the
 * consecutive chunks of one group in a single container (one CodeBlock, one list, one Table).
 */

export type GroupKind = 'code' | 'list' | 'table';

export interface BlockGroup {
  readonly kind: GroupKind;
  /** Ordinal of the group's first chunk: the wrapper's stable identity (and React key). */
  readonly id: number;
  /** 0-based chunk index within the group. */
  readonly index: number;
  /** `code`: the fence's language (sanitized info-string word), if any. */
  readonly language?: string;
  /** `list`: ordered list? */
  readonly ordered?: boolean;
  /** `list`: number of the first item (ordered lists). */
  readonly start?: number;
  /** `list`: this chunk contains GFM task items. */
  readonly taskList?: boolean;
}

declare module 'hast' {
  interface RootData {
    /** Present on chunk blocks only. */
    markdownGroup?: BlockGroup;
  }
}
