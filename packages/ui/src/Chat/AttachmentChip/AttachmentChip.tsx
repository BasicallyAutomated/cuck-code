/**
 * AttachmentChip — one file on a draft: a thumbnail (images with a resolved preview) or an icon by file kind, the
 * name, then one detail line that follows the upload: kind and size; "Uploading 45%" over a progress bar (Base UI
 * Progress: a named progressbar with its value text); or, after a failure, why, with Retry. Remove is always last.
 */
import { Progress } from '@base-ui/react/progress';
import { t } from '../../adapters/strings.ts';
import type { AttachmentChipProps } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { IconButton } from '../../IconButton/IconButton.tsx';
import { cx } from '../../lib/cx.ts';
import { fileDetails, fileKind, formatPercent } from '../format.ts';
import { FileThumb } from '../FileThumb.tsx';
import styles from './AttachmentChip.module.css';

export function AttachmentChip({ file, previewSrc, progress, error, onRemove, onRetry }: AttachmentChipProps) {
  const failed = error !== undefined;
  const uploading = !failed && progress !== undefined && progress < 1;
  const kind = fileKind(file.mimeType);
  return (
    <div
      className={cx(styles['attachment-chip'], failed && styles['failed'])}
      data-ui="attachment-chip"
      data-state={failed ? 'error' : uploading ? 'uploading' : 'ready'}
    >
      <FileThumb kind={kind} src={kind === 'image' ? previewSrc : undefined} size="sm" />
      <span className={styles['text']}>
        <span className={styles['name']}>{file.name}</span>
        {failed ? (
          <span className={styles['error']}>
            <Icon name="error" size="sm" />
            {error}
          </span>
        ) : uploading ? (
          <span className={styles['details']}>
            {t('ui.attachment.uploading', { percent: formatPercent(progress) })}
          </span>
        ) : (
          <span className={styles['details']}>{fileDetails(file.mimeType, file.sizeBytes)}</span>
        )}
      </span>
      {failed && onRetry !== undefined ? (
        <IconButton icon="regenerate" size="sm" label={t('ui.attachment.retry')} onClick={onRetry} />
      ) : null}
      {onRemove === undefined ? null : (
        <IconButton icon="close" size="sm" label={t('ui.attachment.remove', { name: file.name })} onClick={onRemove} />
      )}
      {uploading ? (
        <Progress.Root
          value={Math.round(progress * 100)}
          aria-label={t('ui.attachment.progress', { name: file.name })}
          className={styles['progress']}
        >
          <Progress.Track className={styles['track']}>
            <Progress.Indicator className={styles['indicator']} />
          </Progress.Track>
        </Progress.Root>
      ) : null}
    </div>
  );
}
