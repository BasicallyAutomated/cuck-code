/** The surface's own More rows on a message (./more-items.tsx): what it does for each; null: it offers none. */
import { createContext } from 'react';
import type { Message } from '../../../api/contract/index.ts';

/** What the surface does for a message's own rows; absent member: no such row. Keep it stable (rows are memoized). */
export interface MessageMore {
  /** Copies the message's link (call inside the click: the clipboard needs the gesture). */
  readonly copyLink?: (message: Message) => void;
  /** Opens the report of a reply. */
  readonly report?: (message: Message) => void;
}

export const MessageMoreContext = createContext<MessageMore | null>(null);
