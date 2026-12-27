/**
 * CallTile — one participant of a call (props and when to use it: ../../types.ts). A group named with everything it
 * shows ("Sam Rivera, speaking, muted"); inside, the MediaStreamView (camera mirrored for `self`, a screen shown
 * whole) or the Avatar on the raised surface, and a label strip with the name, a mic-off icon and a status. Speaking
 * draws an accent ring (the words say it too). `mini` keeps only the picture and a short name.
 */
import { t } from '../../adapters/strings.ts';
import { Avatar } from '../../Avatar/Avatar.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { formatFacts } from '../../Chat/format.ts';
import type { CallTileProps } from '../../types.ts';
import { MediaStreamView } from '../MediaStreamView/MediaStreamView.tsx';
import styles from './CallTile.module.css';

export function CallTile({
  name,
  stream = null,
  video = true,
  avatar,
  muted = false,
  speaking = false,
  self = false,
  kind = 'camera',
  size = 'grid',
  status,
  audible = false,
}: CallTileProps) {
  const screen = kind === 'screen';
  const shown = screen
    ? t('ui.call.screenOf', { name })
    : self
      ? t('ui.call.you', { name })
      : t('ui.call.person', { name });
  const showVideo = video && stream !== null;
  const states = [
    shown,
    ...(speaking ? [t('ui.call.speaking')] : []),
    ...(muted && !screen ? [t('ui.call.muted')] : []),
    ...(!showVideo && !screen ? [t('ui.call.cameraOff')] : []),
    ...(status === undefined ? [] : [status]),
  ];
  return (
    <div
      role="group"
      aria-label={formatFacts(states)}
      className={cx(styles['tile'], styles[size], speaking && styles['speaking'])}
      data-ui="call-tile"
      data-kind={kind}
    >
      <div className={styles['media']}>
        {showVideo ? (
          <MediaStreamView
            stream={stream}
            fit={screen ? 'contain' : 'cover'}
            mirrored={self && !screen}
            audible={audible}
          />
        ) : (
          <div className={styles['avatar']}>
            <Avatar label={shown} size={size === 'mini' ? 'md' : 'lg'} {...(avatar ?? {})} />
            {audible && stream !== null ? (
              // Camera off but the sound still plays: a hidden player for it.
              <span className={styles['sound']}>
                <MediaStreamView stream={stream} audible />
              </span>
            ) : null}
          </div>
        )}
      </div>
      <div className={styles['label']} aria-hidden="true">
        {muted && !screen ? (
          <span className={styles['icon']}>
            <Icon name="micOff" size="sm" />
          </span>
        ) : null}
        <span className={styles['name']}>{shown}</span>
        {status === undefined ? null : <span className={styles['status']}>{status}</span>}
      </div>
    </div>
  );
}
