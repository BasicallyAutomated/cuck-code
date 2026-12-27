/**
 * NotificationMatrix — kinds of notification (rows, grouped) × delivery channels (columns), each cell a ChannelToggle
 * (NotificationMatrixProps). A table in a named, focusable ScrollArea, so a matrix wider than the panel scrolls
 * sideways by keyboard too; the kind column stays in view.
 */
import { t } from '../../adapters/strings.ts';
import type { NotificationMatrixProps } from '../../types.ts';
import { ScrollArea } from '../../ScrollArea/ScrollArea.tsx';
import { NotificationMatrixRow } from '../NotificationMatrixRow/NotificationMatrixRow.tsx';
import styles from './NotificationMatrix.module.css';

export function NotificationMatrix({ label, channels, groups, onToggle, disabled = false }: NotificationMatrixProps) {
  return (
    <div className={styles['notification-matrix']} data-ui="notification-matrix">
      <ScrollArea label={label} focusable orientation="horizontal">
        <table className={styles['table']}>
          <thead>
            <tr>
              <th scope="col" className={styles['corner']}>
                {t('ui.reach.matrix.kind')}
              </th>
              {channels.map((channel) => (
                <th key={channel.id} scope="col" className={styles['channel']}>
                  {channel.label}
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.id}>
              {group.label === undefined ? null : (
                <tr>
                  <th scope="colgroup" colSpan={channels.length + 1} className={styles['group']}>
                    {group.label}
                  </th>
                </tr>
              )}
              {group.kinds.map((kind) => (
                <NotificationMatrixRow
                  key={kind.id}
                  kind={kind}
                  channels={channels}
                  onToggle={onToggle}
                  disabled={disabled}
                />
              ))}
            </tbody>
          ))}
        </table>
      </ScrollArea>
    </div>
  );
}
