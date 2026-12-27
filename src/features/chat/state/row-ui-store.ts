/**
 * RowUiStore — per-row UI state that must survive virtualization unmounts: a code block's "Show more" steps,
 * whether the user loaded an image. Keyed by (row key, block slot); rendered markdown reads it through
 * MarkdownUiStateContext (src/app/markdown), so a row scrolled away and back comes back exactly as
 * the user left it.
 *
 * Plain data, no subscriptions: the value is read when a block mounts and written by the block itself, which
 * keeps its own React state in sync while it stays mounted. Entries are dropped with their conversation.
 */
import type { MarkdownUiState } from '../../../app/markdown/index.ts';
import type { RowKey } from './timeline-index.ts';

export class RowUiStore implements MarkdownUiState {
  readonly #values = new Map<RowKey, Map<string, number>>();

  get(rowKey: RowKey, slot: string): number | undefined {
    return this.#values.get(rowKey)?.get(slot);
  }

  set(rowKey: RowKey, slot: string, value: number): void {
    let row = this.#values.get(rowKey);
    if (!row) {
      row = new Map();
      this.#values.set(rowKey, row);
    }
    row.set(slot, value);
  }

  forget(rowKeys: Iterable<RowKey>): void {
    for (const key of rowKeys) this.#values.delete(key);
  }
}
