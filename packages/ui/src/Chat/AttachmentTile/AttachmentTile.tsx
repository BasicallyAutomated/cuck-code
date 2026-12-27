/**
 * AttachmentTile — the files a message carries, as a list named "Attachments". Images come first in a grid of up
 * to four cells (one image shows alone at its own aspect ratio; three put the first in a tall cell); with more than
 * four, the fourth cell is dimmed under "+N" and opens the gallery there. Other files follow as cards: the kind's
 * icon, the name and "PDF · 2.4 MB". With `onOpen`, every image and card is a Pressable named "Open <name>";
 * without it they are plain content (images keep the file name as their text alternative).
 */
import type { ReactNode } from 'react';
import { t } from '../../adapters/strings.ts';
import type { AttachmentItem, AttachmentTileProps } from '../../types.ts';
import { formatCount, pluralForm } from '../../lib/count.ts';
import { cx } from '../../lib/cx.ts';
import { Pressable } from '../../primitives/Pressable.tsx';
import hidden from '../../primitives/visually-hidden.module.css';
import { fileDetails, fileKind } from '../format.ts';
import { FileThumb } from '../FileThumb.tsx';
import styles from './AttachmentTile.module.css';

/** Image cells in the grid; the last one carries "+N" when there are more. */
const GRID_MAX = 4;

function ImageCell({
  item,
  more,
  single,
  onOpen,
}: {
  readonly item: AttachmentItem;
  readonly more: number;
  readonly single: boolean;
  readonly onOpen: ((id: string) => void) | undefined;
}) {
  // A lone image keeps its own aspect ratio (its intrinsic size reserves the space before it loads).
  const size = single ? { width: item.file.width, height: item.file.height } : {};
  // Without onOpen the picture itself is the content, named by the file; with it, the button carries the name.
  const named = onOpen === undefined;
  const picture: ReactNode =
    item.previewSrc === undefined ? (
      <>
        <FileThumb kind="image" size="fill" />
        {named ? <span className={hidden['visually-hidden']}>{item.file.name}</span> : null}
      </>
    ) : (
      <img
        src={item.previewSrc}
        alt={named ? item.file.name : ''}
        {...size}
        draggable={false}
        className={styles['picture']}
      />
    );
  const overlay =
    more > 0 ? (
      <span className={styles['more']} aria-hidden={named ? undefined : true}>
        <span className={styles['more-label']}>{t('ui.attachment.more', { count: formatCount(more) })}</span>
      </span>
    ) : null;
  if (onOpen === undefined) {
    return (
      <li className={styles['cell']}>
        {picture}
        {overlay}
      </li>
    );
  }
  const label =
    more > 0
      ? t(`ui.attachment.openMore.${pluralForm(more)}`, { name: item.file.name, count: formatCount(more) })
      : t('ui.attachment.open', { name: item.file.name });
  return (
    <li className={styles['cell']}>
      <Pressable
        appearance="bare"
        data-ui="pressable"
        aria-label={label}
        className={styles['cell-button']}
        onClick={() => {
          onOpen(item.id);
        }}
      >
        {picture}
        {overlay}
      </Pressable>
    </li>
  );
}

function FileCard({
  item,
  onOpen,
}: {
  readonly item: AttachmentItem;
  readonly onOpen: ((id: string) => void) | undefined;
}) {
  const body = (
    <>
      <FileThumb kind={fileKind(item.file.mimeType)} size="sm" />
      <span className={styles['file-text']}>
        <span className={styles['file-name']}>{item.file.name}</span>
        <span className={styles['file-details']}>{fileDetails(item.file.mimeType, item.file.sizeBytes)}</span>
      </span>
    </>
  );
  return (
    <li className={styles['file-item']}>
      {onOpen === undefined ? (
        <span className={styles['file']}>{body}</span>
      ) : (
        <Pressable
          appearance="secondary"
          data-ui="pressable"
          className={cx(styles['file'], styles['file-button'])}
          onClick={() => {
            onOpen(item.id);
          }}
        >
          {body}
        </Pressable>
      )}
    </li>
  );
}

export function AttachmentTile({ attachments, onOpen }: AttachmentTileProps) {
  const images = attachments.filter((item) => fileKind(item.file.mimeType) === 'image');
  const files = attachments.filter((item) => fileKind(item.file.mimeType) !== 'image');
  const shown = images.slice(0, GRID_MAX);
  const extra = images.length - shown.length;
  return (
    <div
      className={styles['attachment-tile']}
      data-ui="attachment-tile"
      role="group"
      aria-label={t('ui.attachment.listLabel')}
    >
      {shown.length > 0 ? (
        <ul className={styles['grid']} data-count={shown.length}>
          {shown.map((item, index) => (
            <ImageCell
              key={item.id}
              item={item}
              single={shown.length === 1}
              more={index === shown.length - 1 ? extra : 0}
              onOpen={onOpen}
            />
          ))}
        </ul>
      ) : null}
      {files.length > 0 ? (
        <ul className={styles['files']}>
          {files.map((item) => (
            <FileCard key={item.id} item={item} onOpen={onOpen} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}
