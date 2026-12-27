/**
 * HunkActions — Accept and Reject for one hunk while it is pending; once decided (or without `onDecision`), the
 * decision as an icon and a word in its tone. A group named by the hunk ("lines 12–17"), and each button described
 * by it too, so "Accept" is never ambiguous among a file's many hunks. With `askNote`, Reject first opens a short
 * note for the agent (optional, focused): Reject there (or Enter) decides with it, Cancel (or Escape) goes back to
 * Reject.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { HunkActionsProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { TextArea } from '../../TextArea/TextArea.tsx';
import { VisuallyHidden } from '../../VisuallyHidden/VisuallyHidden.tsx';
import styles from './HunkActions.module.css';

export function HunkActions({ hunkLabel, decision, onDecision, disabled = false, askNote = false }: HunkActionsProps) {
  const describedBy = useId();
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const rejectButton = useRef<HTMLButtonElement>(null);
  // Into the note when it opens; back to the Reject that opened it when it closes (never on the first render).
  const opened = useRef(false);
  useEffect(() => {
    if (noting) field.current?.focus();
    else if (opened.current) rejectButton.current?.focus();
    opened.current ||= noting;
  }, [noting]);
  if (decision !== 'pending' || onDecision === undefined) {
    return (
      <span className={cx(styles['decision'], styles[decision])} data-ui="hunk-actions">
        {decision === 'pending' ? null : <Icon name={decision === 'accepted' ? 'check' : 'close'} size="sm" />}
        {t(`ui.code.diff.decision.${decision}`)}
        <VisuallyHidden>{hunkLabel}</VisuallyHidden>
      </span>
    );
  }
  const reject = (): void => {
    const said = note.trim();
    if (said === '') onDecision('rejected');
    else onDecision('rejected', said);
  };
  const cancel = (): void => {
    setNoting(false);
    setNote('');
  };
  if (noting)
    return (
      <div className={styles['note']} role="group" aria-label={hunkLabel} data-ui="hunk-actions">
        <TextArea
          ref={field}
          label={t('ui.code.diff.rejectNote.label')}
          description={t('ui.code.diff.rejectNote.description')}
          value={note}
          onChange={setNote}
          rows={2}
          disabled={disabled}
          enterKeyHint="send"
          aria-keyshortcuts="Enter Escape"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              cancel();
            } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!disabled) reject();
            }
          }}
        />
        <div className={styles['hunk-actions']}>
          <Button size="sm" variant="danger" icon="close" disabled={disabled} onClick={reject}>
            {t('ui.code.diff.reject')}
          </Button>
          <Button size="sm" variant="ghost" disabled={disabled} onClick={cancel}>
            {t('ui.code.diff.rejectNote.cancel')}
          </Button>
        </div>
      </div>
    );
  return (
    <div className={styles['hunk-actions']} role="group" aria-label={hunkLabel} data-ui="hunk-actions">
      <VisuallyHidden id={describedBy}>{hunkLabel}</VisuallyHidden>
      <Button
        size="sm"
        variant="secondary"
        icon="check"
        disabled={disabled}
        aria-describedby={describedBy}
        onClick={() => {
          onDecision('accepted');
        }}
      >
        {t('ui.code.diff.accept')}
      </Button>
      <Button
        ref={rejectButton}
        size="sm"
        variant="ghost"
        icon="close"
        disabled={disabled}
        aria-describedby={describedBy}
        onClick={() => {
          if (askNote) setNoting(true);
          else onDecision('rejected');
        }}
      >
        {t('ui.code.diff.reject')}
      </Button>
    </div>
  );
}
