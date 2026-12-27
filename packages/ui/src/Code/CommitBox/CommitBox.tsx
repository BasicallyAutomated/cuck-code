/**
 * CommitBox — the message (TextArea; Mod+Enter commits), what the commit takes ("3 files to commit", or "Nothing to
 * commit"), a line on the repository's git hooks (skipped by default: a hook runs code from the repository), and the
 * Commit button, described by those lines (so it says why it cannot commit yet).
 */
import { useId, type KeyboardEvent } from 'react';
import { t } from '../../adapters/strings.ts';
import type { CommitBoxProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { TextArea } from '../../TextArea/TextArea.tsx';
import styles from './CommitBox.module.css';

export function CommitBox({
  label,
  value,
  onChange,
  onCommit,
  fileCount,
  runsHooks = false,
  pending = false,
  error,
  disabled = false,
}: CommitBoxProps) {
  const factsId = useId();
  const blocked = fileCount === 0 || value.trim() === '' || disabled;
  const commit = (): void => {
    if (blocked || pending) return;
    onCommit();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      commit();
    }
  };
  const count =
    fileCount === 0
      ? t('ui.codeWorkspace.commit.nothing')
      : t(`ui.codeWorkspace.commit.files.${pluralForm(fileCount)}`, { count: formatCount(fileCount) });
  return (
    <div className={styles['commit-box']} data-ui="commit-box">
      <TextArea
        label={label ?? t('ui.codeWorkspace.commit.label')}
        value={value}
        onChange={onChange}
        onKeyDown={onKeyDown}
        rows={3}
        disabled={disabled}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        {...(error === undefined ? {} : { error })}
      />
      <div id={factsId} className={styles['facts']}>
        <span>{count}</span>
        {fileCount > 0 && value.trim() === '' ? <span>{t('ui.codeWorkspace.commit.needsMessage')}</span> : null}
        <span className={styles['hooks']}>
          {runsHooks ? t('ui.codeWorkspace.commit.hooksRun') : t('ui.codeWorkspace.commit.hooksSkipped')}
        </span>
      </div>
      <div className={styles['actions']}>
        <Button
          variant="primary"
          icon="check"
          loading={pending}
          disabled={blocked}
          aria-describedby={factsId}
          onClick={commit}
        >
          {t('ui.codeWorkspace.commit.submit')}
        </Button>
      </div>
    </div>
  );
}
