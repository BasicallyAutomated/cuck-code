/**
 * CommentComposer — write a comment: a growing field, Send (Mod+Enter too) and, with `files`, an Attach toggle that
 * shows a FileDropzone plus the picked files as AttachmentChips (CommentComposerProps).
 */
import { useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { CommentComposerProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { AttachmentChip } from '../../Chat/AttachmentChip/AttachmentChip.tsx';
import { FileDropzone } from '../../FileDropzone/FileDropzone.tsx';
import { IconButton } from '../../IconButton/IconButton.tsx';
import { TextArea } from '../../TextArea/TextArea.tsx';
import styles from './CommentComposer.module.css';

export function CommentComposer({
  label,
  value,
  onChange,
  onSubmit,
  placeholder,
  submitLabel = t('ui.work.comments.submit'),
  pending = false,
  disabled = false,
  files,
}: CommentComposerProps) {
  const [attaching, setAttaching] = useState(false);
  const empty = value.trim() === '' && (files?.items.length ?? 0) === 0;
  const submit = (): void => {
    if (!empty && !pending && !disabled) onSubmit();
  };
  return (
    <div className={styles['comment-composer']} data-ui="comment-composer">
      <TextArea
        label={label}
        hideLabel
        value={value}
        onChange={onChange}
        rows={2}
        disabled={disabled}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        {...(placeholder === undefined ? {} : { placeholder })}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            submit();
          }
        }}
      />
      {files !== undefined && attaching ? (
        <FileDropzone
          label={t('ui.work.comments.files')}
          onFiles={files.onAdd}
          {...(files.accept === undefined ? {} : { accept: files.accept })}
          {...(files.maxSize === undefined ? {} : { maxSize: files.maxSize })}
        />
      ) : null}
      {files === undefined || files.items.length === 0 ? null : (
        <ul className={styles['files']} aria-label={t('ui.work.comments.files')}>
          {files.items.map(({ id, ...chip }) => (
            <li key={id}>
              <AttachmentChip
                {...chip}
                onRemove={() => {
                  files.onRemove(id);
                }}
                {...(files.onRetry === undefined
                  ? {}
                  : {
                      onRetry: () => {
                        files.onRetry?.(id);
                      },
                    })}
              />
            </li>
          ))}
        </ul>
      )}
      <div className={styles['actions']}>
        {files === undefined ? null : (
          <IconButton
            icon="attach"
            label={t('ui.work.comments.attach')}
            pressed={attaching}
            onClick={() => {
              setAttaching((open) => !open);
            }}
            disabled={disabled}
          />
        )}
        <Button variant="primary" size="sm" onClick={submit} loading={pending} disabled={disabled || empty}>
          {submitLabel}
        </Button>
      </div>
    </div>
  );
}
