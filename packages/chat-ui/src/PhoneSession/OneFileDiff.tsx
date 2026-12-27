/**
 * OneFileDiff — a change as the phone reads it (A2.38): the changed files as a list, and one file's diff at a time
 * with Previous and Next and "File 2 of 5", and back to the list. The diff itself is the host's (`renderDiff`: the
 * app's change review, a DiffView); the list is the kit's ChangesList.
 */
import type { ReactNode } from 'react';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { ChangesList } from '@cuckcode/ui/internal/Code/ChangesList/ChangesList.tsx';
import { IconButton } from '@cuckcode/ui/internal/IconButton/IconButton.tsx';
import { Text } from '@cuckcode/ui/internal/Text/Text.tsx';
import { formatCount } from '@cuckcode/ui/internal/Chat/format.ts';
import type { ChangedFile } from '@cuckcode/ui/internal/types.ts';
import styles from './PhoneSession.module.css';

export interface OneFileDiffProps {
  readonly files: readonly ChangedFile[];
  /** The file on show, or null for the list. */
  readonly selected: string | null;
  readonly onSelect: (path: string | null) => void;
  readonly renderDiff: (file: ChangedFile) => ReactNode;
}

export function OneFileDiff({ files, selected, onSelect, renderDiff }: OneFileDiffProps) {
  const t = useCopy();
  const index = selected === null ? -1 : files.findIndex((file) => file.path === selected);
  const file = index < 0 ? undefined : files[index];
  if (file === undefined) {
    return (
      <div className={styles['changes']} data-ui="phone-changes">
        <ChangesList
          label={t('ui.chat.phone.diff.label')}
          files={files}
          empty={t('ui.chat.phone.diff.empty')}
          onSelect={(picked) => {
            onSelect(picked.path);
          }}
        />
      </div>
    );
  }
  const previous = files[index - 1];
  const next = files[index + 1];
  return (
    <section
      className={styles['one-file']}
      aria-label={t('ui.chat.phone.diff.of', { path: file.path })}
      data-ui="phone-diff"
    >
      <div className={styles['diff-bar']}>
        <Button
          variant="ghost"
          icon="arrowLeft"
          onClick={() => {
            onSelect(null);
          }}
        >
          {t('ui.chat.phone.diff.all')}
        </Button>
        <Text size="sm" tone="muted">
          {t('ui.chat.phone.diff.position', { index: formatCount(index + 1), count: formatCount(files.length) })}
        </Text>
        <IconButton
          icon="chevronLeft"
          size="lg"
          label={t('ui.chat.phone.diff.previous')}
          disabled={previous === undefined}
          onClick={() => {
            if (previous !== undefined) onSelect(previous.path);
          }}
        />
        <IconButton
          icon="chevronRight"
          size="lg"
          label={t('ui.chat.phone.diff.next')}
          disabled={next === undefined}
          onClick={() => {
            if (next !== undefined) onSelect(next.path);
          }}
        />
      </div>
      <Text as="p" mono size="sm" truncate>
        {file.path}
      </Text>
      <div className={styles['diff']}>{renderDiff(file)}</div>
    </section>
  );
}
