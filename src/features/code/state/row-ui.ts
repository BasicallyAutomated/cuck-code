/**
 * The agent transcript's per-row UI state (MarkdownUiStateContext, src/app/markdown): which tool calls, tool groups
 * and reasoning blocks are open, and a code block's "Show more" steps. A long transcript renders only the rows near
 * the view (ChatTranscript), so a row scrolled away and back reads its state here and comes back as it was left.
 * Plain data: a row reads it when it mounts and writes it as it changes. One store per open session.
 */
import type { MarkdownUiState, RowKey } from '../../../app/markdown/index.ts';

export function createRowUiState(): MarkdownUiState {
  const values = new Map<RowKey, Map<string, number>>();
  return {
    get: (rowKey, slot) => values.get(rowKey)?.get(slot),
    set(rowKey, slot, value) {
      let row = values.get(rowKey);
      if (row === undefined) {
        row = new Map();
        values.set(rowKey, row);
      }
      row.set(slot, value);
    },
  };
}
