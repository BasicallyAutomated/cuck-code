/**
 * The mention helpers that go with MentionSuggest:
 *  - `findMentionQuery()`: the "@query" right before the caret, if the user is typing one;
 *  - `applyMention()`: the text with that "@query" replaced by the picked handle;
 *  - `useMentionSuggest()`: the field's keyboard and ARIA while the list is open.
 */
import { useCallback, useId, useState, type KeyboardEvent } from 'react';
import type { MentionCandidate } from '../../types.ts';

export interface MentionQuery {
  /** What follows the "@", up to the caret (may be empty: the list opens on "@" alone). */
  readonly query: string;
  /** Index of the "@" in the text. */
  readonly start: number;
  /** The caret: the end of the query. */
  readonly end: number;
}

/** The longest query worth suggesting for; beyond it the user is not typing a name. */
const MAX_QUERY = 32;

/**
 * The "@query" that ends at the caret, or null. The "@" must start the text or follow a space or an opening
 * bracket (so an email address is not a mention), and the query holds no spaces.
 */
export function findMentionQuery(text: string, caret: number): MentionQuery | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at === -1 || caret - at - 1 > MAX_QUERY) return null;
  const query = before.slice(at + 1);
  if (/\s/.test(query)) return null;
  const previous = at === 0 ? '' : before.charAt(at - 1);
  if (previous !== '' && !/[\s([{"'“‘]/.test(previous)) return null;
  return { query, start: at, end: caret };
}

/** The text with the mention query replaced by "@handle " and where the caret goes after it. */
export function applyMention(
  text: string,
  mention: MentionQuery,
  handle: string,
): { readonly text: string; readonly caret: number } {
  const inserted = `@${handle} `;
  return {
    text: text.slice(0, mention.start) + inserted + text.slice(mention.end),
    caret: mention.start + inserted.length,
  };
}

export interface MentionSuggestOptions {
  readonly open: boolean;
  readonly candidates: readonly MentionCandidate[];
  readonly onSelect: (candidate: MentionCandidate) => void;
  readonly onClose: () => void;
}

export interface MentionSuggestController {
  /** Pass to MentionSuggest. */
  readonly listId: string;
  readonly activeIndex: number;
  readonly setActiveIndex: (index: number) => void;
  /**
   * Call first in the field's onKeyDown: true when it handled the key (Up/Down move, Enter or Tab pick, Escape
   * closes), and the field must do nothing more with it.
   */
  readonly onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  /** Spread onto the TextArea / ComposerField: points it at the list and its highlighted option while open. */
  readonly fieldProps: {
    readonly 'aria-controls'?: string;
    readonly 'aria-activedescendant'?: string;
    readonly 'aria-autocomplete'?: 'list';
  };
}

/** The DOM id of a candidate's option. */
export const mentionOptionId = (listId: string, index: number): string => `${listId}-option-${String(index)}`;

/** Keyboard and ARIA for a text field that drives a MentionSuggest (the APG combobox pattern, list autocomplete). */
export function useMentionSuggest({
  open,
  candidates,
  onSelect,
  onClose,
}: MentionSuggestOptions): MentionSuggestController {
  const listId = useId();
  // The highlight belongs to one result list: a new list starts at its first candidate.
  const [state, setState] = useState<{ readonly list: readonly MentionCandidate[]; readonly index: number }>({
    list: candidates,
    index: 0,
  });
  const activeIndex = state.list === candidates ? Math.min(state.index, Math.max(candidates.length - 1, 0)) : 0;
  const setActiveIndex = useCallback(
    (index: number) => {
      setState({ list: candidates, index });
    },
    [candidates],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || event.nativeEvent.isComposing) return false;
    const count = candidates.length;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (count === 0) return false;
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActiveIndex((activeIndex + step + count) % count);
        break;
      }
      case 'Enter':
      case 'Tab': {
        const candidate = candidates[activeIndex];
        if (candidate === undefined || event.shiftKey) return false;
        onSelect(candidate);
        break;
      }
      case 'Escape':
        onClose();
        break;
      default:
        return false;
    }
    event.preventDefault();
    event.stopPropagation();
    return true;
  };

  const fieldProps =
    open && candidates.length > 0
      ? {
          'aria-controls': listId,
          'aria-activedescendant': mentionOptionId(listId, activeIndex),
          'aria-autocomplete': 'list' as const,
        }
      : {};

  return { listId, activeIndex, setActiveIndex, onKeyDown, fieldProps };
}
