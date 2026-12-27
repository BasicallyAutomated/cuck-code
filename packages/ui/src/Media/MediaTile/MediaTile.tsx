/**
 * MediaTile — one picture or video in a gallery (props and when to use it: ../../types.ts): the preview at its shape
 * (an ImagePlaceholder while `src` is null, a play mark over a video's), then the caption (data, two lines at most)
 * and the detail line. The open control is a Pressable named "Open {caption}" whose hit area covers the tile,
 * described by the detail; `actions` (a Menu) sit above it at the top end.
 */
import { useId, type CSSProperties } from 'react';
import { t } from '../../adapters/strings.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { Pressable } from '../../primitives/Pressable.tsx';
import type { MediaTileProps } from '../../types.ts';
import { ImagePlaceholder } from '../ImagePlaceholder/ImagePlaceholder.tsx';
import styles from './MediaTile.module.css';

export function MediaTile({ src, caption, detail, kind = 'image', aspect = 1, onOpen, actions }: MediaTileProps) {
  const detailId = useId();
  return (
    <div className={styles['tile']} data-ui="media-tile" data-kind={kind}>
      <span className={styles['preview']}>
        {src === null ? (
          <ImagePlaceholder aspect={aspect} />
        ) : (
          <img
            className={styles['image']}
            src={src}
            alt=""
            draggable={false}
            style={{ '--_aspect': String(aspect > 0 ? aspect : 1) } as CSSProperties}
          />
        )}
        {kind === 'video' ? (
          <span className={styles['play']} aria-hidden="true">
            <Icon name="play" />
          </span>
        ) : null}
      </span>
      <span className={styles['text']}>
        <Pressable
          appearance="bare"
          className={styles['open']}
          aria-label={t('ui.image.openMedia', { caption })}
          {...(detail === undefined ? {} : { 'aria-describedby': detailId })}
          onClick={onOpen}
        >
          <span className={styles['caption']}>{caption}</span>
        </Pressable>
        {detail === undefined ? null : (
          <span id={detailId} className={styles['detail']}>
            {detail}
          </span>
        )}
      </span>
      {actions === undefined ? null : <span className={styles['actions']}>{actions}</span>}
    </div>
  );
}
