/**
 * MentionSuggest — the people list under an "@" being typed (props and when to use it: ../../types.ts).
 *
 * Focus never leaves the field: the list is the field's `aria-controls` listbox and the highlighted option its
 * `aria-activedescendant` (both from `useMentionSuggest().fieldProps`), and the field's keys drive it. A pointer
 * picks an option without taking focus from the field. It is the `suggest` Popout preset, like SuggestionPopup
 * (../SuggestionPopup/SuggestSurface.tsx): positioned against `anchor` (the field, or the caret through
 * `useCaretAnchor()`), above it when there is no room below, no focus management, a press outside closes it. The
 * popup is not a dialog (it never takes focus), so it is presentational around the listbox. The count is announced
 * when it changes.
 */
import { useEffect } from 'react';
import { useCopy } from '../../adapters/strings.ts';
import type { MentionSuggestProps } from '../../types.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { Avatar } from '../../Avatar/Avatar.tsx';
import { ListboxBase, ListboxOptionBase } from '../../primitives/ListboxBase.tsx';
import { formatCount, pluralForm } from '../format.ts';
import { SuggestSurface } from '../SuggestionPopup/SuggestSurface.tsx';
import { initialsOf } from '../person.ts';
import { mentionOptionId } from './mention.ts';
import styles from './MentionSuggest.module.css';

export function MentionSuggest({
  open,
  candidates,
  activeIndex,
  listId,
  onSelect,
  onClose,
  anchor,
  loading = false,
}: MentionSuggestProps) {
  const t = useCopy();
  const announce = useAnnounce();
  const count = candidates.length;

  useEffect(() => {
    if (!open || loading) return;
    announce(
      count === 0
        ? t('ui.chat.mention.empty')
        : pluralForm(count) === 'one'
          ? t('ui.chat.mention.count.one', { count: formatCount(count) })
          : t('ui.chat.mention.count.other', { count: formatCount(count) }),
    );
  }, [open, loading, count, announce, t]);

  return (
    <SuggestSurface
      open={open}
      onClose={onClose}
      anchor={anchor}
      positionerClassName={styles['positioner']}
      popupClassName={styles['popup']}
      data-ui="mention-suggest"
    >
      {count === 0 ? (
        <p className={styles['status']}>{loading ? t('ui.chat.mention.loading') : t('ui.chat.mention.empty')}</p>
      ) : (
        <ListboxBase id={listId} label={t('ui.chat.mention.label')} tabIndex={-1} className={styles['list']}>
          {candidates.map((candidate, index) => (
            <ListboxOptionBase
              key={candidate.id}
              id={mentionOptionId(listId, index)}
              selected={index === activeIndex}
              tabIndex={-1}
              className={styles['option']}
              // The field keeps focus (and the caret) while a pointer picks.
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={() => {
                onSelect(candidate);
              }}
              onKeyDown={() => undefined}
            >
              <span aria-hidden="true" className={styles['avatar']}>
                <Avatar
                  label={t('ui.chat.person', { name: candidate.name })}
                  initials={candidate.initials ?? initialsOf(candidate.name)}
                  size="sm"
                  {...(candidate.avatarSrc === undefined ? {} : { src: candidate.avatarSrc })}
                />
              </span>
              <span className={styles['name']}>{candidate.name}</span>
              <span className={styles['handle']}>{t('ui.chat.mention.handle', { handle: candidate.handle })}</span>
            </ListboxOptionBase>
          ))}
        </ListboxBase>
      )}
    </SuggestSurface>
  );
}
