/** DOM ids inside a message article, referenced by the article itself (aria-labelledby / aria-describedby). */
import type { RowKey } from '../state/timeline-index.ts';

export const authorIdOf = (rowKey: RowKey): string => `msg-${rowKey}-author`;
export const timeIdOf = (rowKey: RowKey): string => `msg-${rowKey}-time`;
