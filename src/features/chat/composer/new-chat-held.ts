/** What New chat holds until its chat starts (./NewChatOptions.tsx; the model is the Chat tab store's). */
import type { CodeEffort, ConversationContextPatch } from '../../../api/contract/index.ts';

export interface NewChatHeld {
  readonly effort: CodeEffort | null;
  /** Memory, knowledge bases and the mode. */
  readonly patch: ConversationContextPatch;
}

export const NO_HELD: NewChatHeld = { effort: null, patch: {} };
