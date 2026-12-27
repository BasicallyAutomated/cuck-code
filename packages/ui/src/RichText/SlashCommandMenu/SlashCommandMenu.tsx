/**
 * SlashCommandMenu — the blocks under a "/" being typed in a rich-text editor (props and when to use it:
 * ../../types.ts): a SuggestionPopup whose options are an icon, the block's name and a line of description.
 */
import { useCopy } from '../../adapters/strings.ts';
import type { SlashCommandMenuProps, SuggestionOption } from '../../types.ts';
import { SuggestionPopup } from '../../Chat/SuggestionPopup/SuggestionPopup.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import styles from './SlashCommandMenu.module.css';

export function SlashCommandMenu({
  open,
  commands,
  activeIndex,
  listId,
  onSelect,
  onClose,
  anchor,
}: SlashCommandMenuProps) {
  const t = useCopy();
  const options: SuggestionOption[] = commands.map((command) => ({
    id: command.id,
    content: (
      <span className={styles['command']} data-ui="slash-command-menu">
        <span className={styles['icon']}>
          <Icon name={command.icon} />
        </span>
        <span className={styles['text']}>
          <span className={styles['label']}>{command.label}</span>
          <span className={styles['description']}>{command.description}</span>
        </span>
      </span>
    ),
  }));
  return (
    <SuggestionPopup
      open={open}
      listId={listId}
      activeIndex={activeIndex}
      label={t('ui.richText.slash.label')}
      options={options}
      onSelect={(index) => {
        const command = commands[index];
        if (command !== undefined) onSelect(command);
      }}
      onClose={onClose}
      anchor={anchor}
      emptyText={t('ui.richText.slash.empty')}
      countText={(count) =>
        pluralForm(count) === 'one'
          ? t('ui.richText.slash.count.one', { count: formatCount(count) })
          : t('ui.richText.slash.count.other', { count: formatCount(count) })
      }
    />
  );
}
