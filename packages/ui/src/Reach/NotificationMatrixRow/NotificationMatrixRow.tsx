/**
 * NotificationMatrixRow — one kind's row of a NotificationMatrix (NotificationMatrixRowProps): the kind as the row
 * header (icon, name, description), then a ChannelToggle per channel. Styled by the matrix it sits in.
 */
import { t } from '../../adapters/strings.ts';
import type { NotificationMatrixRowProps } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { ChannelToggle } from '../ChannelToggle/ChannelToggle.tsx';
import styles from './NotificationMatrixRow.module.css';

export function NotificationMatrixRow({ kind, channels, onToggle, disabled = false }: NotificationMatrixRowProps) {
  return (
    <tr data-ui="notification-matrix-row">
      <th scope="row" className={styles['kind']}>
        <span className={styles['kind-head']}>
          {kind.icon === undefined ? null : (
            <span className={styles['kind-icon']}>
              <Icon name={kind.icon} size="sm" />
            </span>
          )}
          <span className={styles['kind-text']}>
            <span className={styles['kind-name']}>{kind.label}</span>
            {kind.description === undefined ? null : (
              <span className={styles['kind-description']}>{kind.description}</span>
            )}
          </span>
        </span>
      </th>
      {channels.map((channel) => (
        <td key={channel.id} className={styles['cell']}>
          <ChannelToggle
            label={t('ui.reach.matrix.toggle', { channel: channel.label, kind: kind.label })}
            checked={kind.channels[channel.id] === true}
            onChange={(on) => {
              onToggle(kind.id, channel.id, on);
            }}
            disabled={disabled || (kind.locked?.includes(channel.id) ?? false)}
            pending={kind.pending?.includes(channel.id) ?? false}
            unavailable={channel.unavailable === true}
          />
        </td>
      ))}
    </tr>
  );
}
