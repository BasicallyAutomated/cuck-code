/**
 * ReviewPrompt — answer a review request in place: Approve, or Request changes with a required note
 * (ReviewPromptProps). The note field opens with focus; Cancel closes it and focus returns to Request changes.
 */
import { useId, useRef, useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { ReviewPromptProps } from '../../types.ts';
import { Heading } from '../../Heading/Heading.tsx';
import { Text } from '../../Text/Text.tsx';
import { TextArea } from '../../TextArea/TextArea.tsx';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import styles from './ReviewPrompt.module.css';

export function ReviewPrompt({
  title,
  description,
  onApprove,
  onRequestChanges,
  pending = null,
  disabled = false,
  approveLabel = t('ui.work.review.approve'),
  requestChangesLabel = t('ui.work.review.requestChanges'),
  noteLabel = t('ui.work.review.note'),
}: ReviewPromptProps) {
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  /** Set when the note field opens: it takes focus once, on mount. */
  const focusNote = useRef(false);
  const headingId = useId();
  const busy = pending !== null || disabled;

  const send = (): void => {
    const trimmed = note.trim();
    if (trimmed === '') {
      setError(true);
      noteRef.current?.focus();
      return;
    }
    onRequestChanges(trimmed);
  };

  return (
    <section className={styles['review-prompt']} aria-labelledby={headingId} data-ui="review-prompt">
      <Heading level={4} size="sm" id={headingId}>
        {title}
      </Heading>
      {description === undefined ? null : (
        <Text size="sm" tone="muted">
          {description}
        </Text>
      )}
      {writing ? (
        <>
          <TextArea
            ref={(element) => {
              noteRef.current = element;
              if (element !== null && focusNote.current) {
                focusNote.current = false;
                element.focus();
              }
            }}
            label={noteLabel}
            value={note}
            rows={3}
            onChange={(value) => {
              setNote(value);
              if (error && value.trim() !== '') setError(false);
            }}
            {...(error ? { error: t('ui.work.review.noteRequired') } : {})}
          />
          <ActionBar
            label={title}
            actions={[
              {
                id: 'send',
                label: t('ui.work.review.send'),
                variant: 'primary',
                onSelect: send,
                loading: pending === 'request_changes',
                disabled: busy && pending !== 'request_changes',
              },
              {
                id: 'cancel',
                label: t('ui.work.review.cancel'),
                variant: 'ghost',
                onSelect: () => {
                  setWriting(false);
                  setError(false);
                },
                disabled: pending !== null,
              },
            ]}
          />
        </>
      ) : (
        <ActionBar
          label={title}
          actions={[
            {
              id: 'approve',
              label: approveLabel,
              icon: 'check',
              variant: 'primary',
              onSelect: onApprove,
              loading: pending === 'approve',
              disabled: busy && pending !== 'approve',
            },
            {
              id: 'request-changes',
              label: requestChangesLabel,
              icon: 'edit',
              onSelect: () => {
                focusNote.current = true;
                setWriting(true);
              },
              disabled: busy,
            },
          ]}
        />
      )}
    </section>
  );
}
