/**
 * ReactionBar — the reactions under a message (props and when to use it: ../../types.ts).
 *
 * Base UI Toolbar: one tab stop, arrow keys between the pills and the add button (APG toolbar). Each pill is a
 * toggle (`aria-pressed` = you reacted) named "👍, 3 reactions: You, Robin and Sam"; the visible count is the
 * number alone. The add button opens a Base UI Popover holding the EmojiPicker; picking closes it and focus
 * returns to the button.
 */
import { Popover as BasePopover } from '@base-ui/react/popover';
import { Toolbar } from '@base-ui/react/toolbar';
import { useState } from 'react';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { CopyText } from '@cuckcode/ui/internal/strings/copy-text.ts';
import type { ReactionBarProps, ReactionData } from '@cuckcode/ui/internal/types.ts';
import { IconButton } from '@cuckcode/ui/internal/IconButton/IconButton.tsx';
import { cx } from '@cuckcode/ui/internal/lib/cx.ts';
import { popupSideOffset } from '@cuckcode/ui/internal/lib/tokens.ts';
import { Pressable } from '@cuckcode/ui/internal/primitives/Pressable.tsx';
import motion from '@cuckcode/ui/internal/primitives/popup-motion.module.css';
import { EmojiPicker } from '../EmojiPicker/EmojiPicker.tsx';
import { formatCount, formatNames, pluralForm } from '@cuckcode/ui/internal/Chat/format.ts';
import styles from './ReactionBar.module.css';

function useReactionName(): (reaction: ReactionData) => CopyText {
  const t = useCopy();
  return ({ emoji, count, reactedByMe, reactors = [] }) => {
    const people = reactedByMe ? [t('ui.chat.you'), ...reactors] : [...reactors];
    const params = { emoji, count: formatCount(count) };
    const one = pluralForm(count) === 'one';
    if (people.length === 0) {
      return one ? t('ui.chat.reactions.anonymous.one', params) : t('ui.chat.reactions.anonymous.other', params);
    }
    const named = { ...params, people: formatNames(people) };
    return one ? t('ui.chat.reactions.named.one', named) : t('ui.chat.reactions.named.other', named);
  };
}

export function ReactionBar({ reactions, onToggle, onAdd, recentEmoji }: ReactionBarProps) {
  const t = useCopy();
  const nameOf = useReactionName();
  const [open, setOpen] = useState(false);
  if (reactions.length === 0 && onAdd === undefined) return null;
  return (
    <Toolbar.Root aria-label={t('ui.chat.reactions.label')} className={styles['bar']} data-ui="reaction-bar">
      {reactions.map((reaction) => (
        <Toolbar.Button
          key={reaction.emoji}
          render={
            <Pressable
              appearance="secondary"
              aria-pressed={reaction.reactedByMe}
              aria-label={nameOf(reaction)}
              className={cx(styles['pill'], reaction.reactedByMe && styles['mine'])}
              onClick={() => {
                onToggle(reaction.emoji);
              }}
            />
          }
        >
          <span className={styles['emoji']} aria-hidden="true">
            {reaction.emoji}
          </span>
          <span className={styles['count']} aria-hidden="true">
            {formatCount(reaction.count)}
          </span>
        </Toolbar.Button>
      ))}
      {onAdd === undefined ? null : (
        <BasePopover.Root open={open} onOpenChange={setOpen}>
          <Toolbar.Button
            render={
              <BasePopover.Trigger render={<IconButton icon="emoji" size="sm" label={t('ui.chat.reactions.add')} />} />
            }
          />
          <BasePopover.Portal>
            <BasePopover.Positioner sideOffset={popupSideOffset} align="start" className={styles['positioner']}>
              <BasePopover.Popup
                aria-label={t('ui.chat.reactions.add')}
                className={cx(styles['popup'], motion['scale'], motion['exit'])}
                data-ui="popover"
              >
                <EmojiPicker
                  {...(recentEmoji === undefined ? {} : { recent: recentEmoji })}
                  onSelect={(emoji) => {
                    setOpen(false);
                    onAdd(emoji);
                  }}
                />
              </BasePopover.Popup>
            </BasePopover.Positioner>
          </BasePopover.Portal>
        </BasePopover.Root>
      )}
    </Toolbar.Root>
  );
}
