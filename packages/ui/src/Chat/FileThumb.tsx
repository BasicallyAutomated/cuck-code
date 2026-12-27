/**
 * FileThumb — a file's square mark: the image preview (cropped, fading in once loaded) or the icon for its kind on
 * a soft tile, which also shows while a preview loads or if it fails. Decorative: the file's name sits beside it.
 * Internal to the chat kit (AttachmentChip, AttachmentTile).
 */
import { useState } from 'react';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { fileKindIcon, type FileKind } from './format.ts';
import styles from './FileThumb.module.css';

export function FileThumb({
  kind,
  src,
  size,
}: {
  readonly kind: FileKind;
  readonly src?: string | undefined;
  /** `fill`: the whole cell it sits in (an image grid cell whose preview has not resolved). */
  readonly size: 'sm' | 'fill';
}) {
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const showPicture = src !== undefined && failed !== src;
  return (
    <span className={cx(styles['file-thumb'], styles[size])} aria-hidden="true">
      <Icon name={fileKindIcon(kind)} size={size === 'sm' ? 'md' : 'lg'} />
      {showPicture ? (
        <img
          src={src}
          alt=""
          draggable={false}
          className={cx(styles['picture'], loaded === src && styles['shown'])}
          onLoad={() => {
            setLoaded(src);
          }}
          onError={() => {
            setFailed(src);
          }}
        />
      ) : null}
    </span>
  );
}
