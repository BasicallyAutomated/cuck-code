/**
 * SuggestionPopup — the positioned list of an inline completion (props and when to use it: ../../types.ts): the
 * `suggest` Popout preset (./SuggestSurface.tsx: positioned against `anchor`, no focus management, the field keeps
 * focus, a press outside closes it). A pointer picks an option without taking focus from the field; the count is
 * announced.
 */
import { useEffect } from 'react';
import type { SuggestionPopupProps } from '../../types.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { ListboxBase, ListboxOptionBase } from '../../primitives/ListboxBase.tsx';
import { suggestionOptionId } from './suggestion.ts';
import { SuggestSurface } from './SuggestSurface.tsx';
import styles from './SuggestionPopup.module.css';

export function SuggestionPopup({
  open,
  listId,
  activeIndex,
  label,
  options,
  onSelect,
  onClose,
  anchor,
  emptyText,
  loading = false,
  loadingText,
  countText,
  side = 'bottom',
}: SuggestionPopupProps) {
  const announce = useAnnounce();
  const count = options.length;

  useEffect(() => {
    if (!open || loading) return;
    if (count === 0) announce(emptyText);
    else if (countText !== undefined) announce(countText(count));
  }, [open, loading, count, announce, emptyText, countText]);

  return (
    <SuggestSurface
      open={open}
      onClose={onClose}
      anchor={anchor}
      side={side}
      positionerClassName={styles['positioner']}
      popupClassName={styles['popup']}
    >
      {count === 0 ? (
        <p className={styles['status']}>{loading && loadingText !== undefined ? loadingText : emptyText}</p>
      ) : (
        <ListboxBase id={listId} label={label} tabIndex={-1} className={styles['list']}>
          {options.map((option, index) => (
            <ListboxOptionBase
              key={option.id}
              id={suggestionOptionId(listId, index)}
              selected={index === activeIndex}
              tabIndex={-1}
              className={styles['option']}
              // The field keeps focus (and the caret) while a pointer picks.
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={() => {
                onSelect(index);
              }}
              onKeyDown={() => undefined}
            >
              {option.content}
            </ListboxOptionBase>
          ))}
        </ListboxBase>
      )}
    </SuggestSurface>
  );
}
