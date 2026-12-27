/**
 * Avatar — a named image (role="img" + label) showing a picture, initials or an icon; what is drawn inside is
 * decorative. A picture covers the initials once it has loaded; until then, or if it fails, the initials show.
 * `presence` adds a PresenceDot glyph on the bottom end edge, outside the clipped circle but inside the avatar's
 * box (so the box is the same size with or without it), and the name says it too ("Ada Lovelace, away"); without
 * it the avatar renders exactly as before (one element).
 */
import { useState } from 'react';
import type { AvatarProps, ControlSize } from '../types.ts';
import type { IconSize } from '../contract/app-contract.generated.ts';
import { Icon } from '../Icon/Icon.tsx';
import { cx } from '../lib/cx.ts';
import { PresenceGlyph } from '../PresenceDot/PresenceDot.tsx';
import { namedPresence } from '../PresenceDot/presence.ts';
import styles from './Avatar.module.css';

const ICON_SIZE: Readonly<Record<ControlSize, IconSize>> = { sm: 'sm', md: 'md', lg: 'lg' };

export function Avatar({ label, icon, initials, src, tone = 'neutral', size = 'md', presence }: AvatarProps) {
  // Keyed by URL: a new picture starts hidden again until it has loaded.
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const showPicture = src !== undefined && failed !== src;
  const content = (
    <>
      {icon !== undefined ? (
        <Icon name={icon} size={ICON_SIZE[size]} />
      ) : (
        <span aria-hidden="true" className={styles['initials']}>
          {initials}
        </span>
      )}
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
    </>
  );
  const circle = cx(styles['avatar'], styles[tone], styles[size]);
  if (presence === undefined) {
    return (
      <span role="img" aria-label={label} className={circle} data-ui="avatar">
        {content}
      </span>
    );
  }
  return (
    <span role="img" aria-label={namedPresence(label, presence)} className={styles['frame']} data-ui="avatar">
      <span className={circle}>{content}</span>
      <span className={cx(styles['presence'], styles[`presence-${size}`])}>
        <PresenceGlyph presence={presence} />
      </span>
    </span>
  );
}
