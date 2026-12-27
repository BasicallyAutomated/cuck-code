/**
 * EditingBar — above the composer while a message of yours is edited (props and when to use it: ../../types.ts): an
 * edit mark, what is happening, what Send will do, and Cancel at the end. One look for every chat (the Code tab's
 * agent column, its projectless chats and phone, the Chat tab): the words come from the caller, which knows what an
 * edit does there (a version kept, or the chat taken back). A plain block, not a live region: the Edit action that
 * opens it moves focus to the composer.
 */
import type { EditingBarProps } from '@cuckcode/ui/internal/types.ts';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { Text } from '@cuckcode/ui/internal/Text/Text.tsx';
import styles from './EditingBar.module.css';

export function EditingBar({ title, description, cancelLabel, onCancel }: EditingBarProps) {
  return (
    <div className={styles['bar']} data-ui="editing-bar">
      <span className={styles['mark']}>
        <Icon name="edit" size="sm" />
      </span>
      <span className={styles['text']}>
        <Text size="sm" weight="semibold">
          {title}
        </Text>
        <Text size="xs" tone="muted">
          {description}
        </Text>
      </span>
      <Button size="sm" variant="ghost" onClick={onCancel}>
        {cancelLabel}
      </Button>
    </div>
  );
}
