/**
 * The helpers that go with PromptSuggest:
 *  - `findSlashQuery()`: the "/query" right before the caret, if the user is typing one;
 *  - `applyPrompt()`: the text with that "/query" replaced by the prompt's text;
 *  - `usePromptSuggest()`: the field's keyboard and ARIA while the list is open (SuggestionPopup's hook).
 */
import type { PromptCandidate } from '@cuckcode/ui/internal/types.ts';
import {
  useSuggestionList,
  type SuggestionListController,
} from '@cuckcode/ui/internal/Chat/SuggestionPopup/suggestion.ts';

export interface SlashQuery {
  /** What follows the "/", up to the caret (may be empty: the list opens on "/" alone). */
  readonly query: string;
  /** Index of the "/" in the text. */
  readonly start: number;
  /** The caret: the end of the query. */
  readonly end: number;
}

/** The longest query worth suggesting for; beyond it the user is writing, not picking. */
const MAX_QUERY = 40;

/**
 * The "/query" that ends at the caret, or null. The "/" must start the text or follow whitespace (so a path or a
 * fraction is not a command), and the query holds no whitespace.
 */
export function findSlashQuery(text: string, caret: number): SlashQuery | null {
  const before = text.slice(0, caret);
  const slash = before.lastIndexOf('/');
  if (slash === -1 || caret - slash - 1 > MAX_QUERY) return null;
  const query = before.slice(slash + 1);
  if (/\s/u.test(query)) return null;
  const previous = slash === 0 ? '' : before.charAt(slash - 1);
  if (previous !== '' && !/\s/u.test(previous)) return null;
  return { query, start: slash, end: caret };
}

/** The text with the slash query replaced by `body`, and where the caret goes (after it). */
export function applyPrompt(
  text: string,
  slash: SlashQuery,
  body: string,
): { readonly text: string; readonly caret: number } {
  return {
    text: text.slice(0, slash.start) + body + text.slice(slash.end),
    caret: slash.start + body.length,
  };
}

export interface PromptSuggestOptions {
  readonly open: boolean;
  readonly candidates: readonly PromptCandidate[];
  readonly onSelect: (candidate: PromptCandidate) => void;
  readonly onClose: () => void;
}

/** Keyboard and ARIA for a text field that drives a PromptSuggest. */
export function usePromptSuggest({
  open,
  candidates,
  onSelect,
  onClose,
}: PromptSuggestOptions): SuggestionListController {
  return useSuggestionList({
    open,
    count: candidates.length,
    resetKey: candidates,
    onSelect: (index) => {
      const candidate = candidates[index];
      if (candidate !== undefined) onSelect(candidate);
    },
    onClose,
  });
}
