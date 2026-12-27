/**
 * The keyboard and ARIA half of SuggestionPopup (the APG combobox pattern with list autocomplete), for any inline
 * completion a text field drives: Up/Down move the highlight, Enter or Tab pick, Escape closes; the field keeps focus
 * and points at the list (`aria-controls`) and the highlighted option (`aria-activedescendant`).
 */
import { useCallback, useId, useState, type KeyboardEvent } from 'react';

export interface SuggestionListOptions {
  readonly open: boolean;
  /** How many options the list shows now. */
  readonly count: number;
  /** A new list of options (a new array per query) resets the highlight to the first. */
  readonly resetKey?: unknown;
  readonly onSelect: (index: number) => void;
  readonly onClose: () => void;
}

export interface SuggestionListController {
  /** Pass to SuggestionPopup. */
  readonly listId: string;
  readonly activeIndex: number;
  readonly setActiveIndex: (index: number) => void;
  /** Call first in the field's onKeyDown: true when it handled the key and the field must do nothing more. */
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => boolean;
  /** Spread onto the TextArea / ComposerField while the list is open. */
  readonly fieldProps: {
    readonly 'aria-controls'?: string;
    readonly 'aria-activedescendant'?: string;
    readonly 'aria-autocomplete'?: 'list';
  };
}

/** The DOM id of an option. */
export const suggestionOptionId = (listId: string, index: number): string => `${listId}-option-${String(index)}`;

export function useSuggestionList({
  open,
  count,
  resetKey,
  onSelect,
  onClose,
}: SuggestionListOptions): SuggestionListController {
  const listId = useId();
  // The highlight belongs to one result list: a new list starts at its first option.
  const [state, setState] = useState<{ readonly key: unknown; readonly index: number }>({ key: resetKey, index: 0 });
  const activeIndex = Object.is(state.key, resetKey) ? Math.min(state.index, Math.max(count - 1, 0)) : 0;
  const setActiveIndex = useCallback(
    (index: number) => {
      setState({ key: resetKey, index });
    },
    [resetKey],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): boolean => {
    if (!open || event.nativeEvent.isComposing) return false;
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
        if (count === 0 || event.shiftKey) return false;
        onSelect(activeIndex);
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
    open && count > 0
      ? {
          'aria-controls': listId,
          'aria-activedescendant': suggestionOptionId(listId, activeIndex),
          'aria-autocomplete': 'list' as const,
        }
      : {};

  return { listId, activeIndex, setActiveIndex, onKeyDown, fieldProps };
}
