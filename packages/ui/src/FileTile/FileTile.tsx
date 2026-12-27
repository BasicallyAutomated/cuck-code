/**
 * FileTile — one file or folder in a browser: a preview (an image's resolved picture, else the icon for its kind),
 * the name, and a details line ("PDF · 2.4 MB · Updated yesterday"). The name is a Pressable whose hit area covers
 * the whole tile (open it), described by the details line; `actions` (a Menu) sit above it, at the end. `tile` is a
 * card for grids, `row` one line for lists.
 */
import { useId } from 'react';
import { t } from '../adapters/strings.ts';
import type { FileTileProps } from '../types.ts';
import { fileKind, fileKindLabel, formatBytes } from '../Chat/format.ts';
import { FileThumb } from '../Chat/FileThumb.tsx';
import { Icon } from '../Icon/Icon.tsx';
import { useIntentHandlers } from '../Link/link-intent.ts';
import { Pressable } from '../primitives/Pressable.tsx';
import styles from './FileTile.module.css';

export function FileTile({
  name,
  kind,
  mimeType,
  sizeBytes,
  detail,
  previewSrc,
  layout = 'tile',
  onOpen,
  openIntent,
  actions,
}: FileTileProps) {
  const detailsId = useId();
  const intent = useIntentHandlers(openIntent?.intent, openIntent?.key ?? '');
  const folder = kind === 'folder';
  const type = folder ? null : fileKind(mimeType ?? '');
  const facts = [
    folder ? t('ui.fileTile.folder') : fileKindLabel(type ?? 'file'),
    ...(sizeBytes === undefined || folder ? [] : [formatBytes(sizeBytes)]),
    ...(detail === undefined ? [] : [detail]),
  ];
  return (
    <div className={styles['file-tile']} data-ui="file-tile" data-layout={layout}>
      <span className={styles['preview']}>
        {folder ? (
          <span className={styles['folder']} aria-hidden="true">
            <Icon name="folder" size={layout === 'tile' ? 'lg' : 'md'} />
          </span>
        ) : (
          <FileThumb
            kind={type ?? 'file'}
            src={type === 'image' ? previewSrc : undefined}
            size={layout === 'tile' ? 'fill' : 'sm'}
          />
        )}
      </span>
      <span className={styles['text']}>
        <Pressable
          {...intent}
          appearance="bare"
          data-ui="pressable"
          className={styles['open']}
          aria-describedby={detailsId}
          onClick={onOpen}
        >
          <span className={styles['name']}>{name}</span>
        </Pressable>
        <span id={detailsId} className={styles['details']}>
          {facts.join(t('ui.attachment.separator'))}
        </span>
      </span>
      {actions === undefined ? null : <span className={styles['actions']}>{actions}</span>}
    </div>
  );
}
