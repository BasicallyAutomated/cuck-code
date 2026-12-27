/** InviteList — pending invitations, each with details, status, facts and its own ActionBar (InviteListProps). */
import type { CopyText } from '../../strings/copy-text.ts';
import type { InviteListProps, InviteRow } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { EmptyState } from '../../EmptyState/EmptyState.tsx';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { MetaLine } from '../../MetaLine/MetaLine.tsx';
import styles from './InviteList.module.css';

export function InviteList<T extends InviteRow>({ label, invites, actions, empty }: InviteListProps<T>) {
  if (invites.length === 0 && empty !== undefined) return <EmptyState {...empty} />;
  return (
    <ul className={styles['invite-list']} aria-label={label} data-ui="invite-list">
      {invites.map((invite) => (
        <li key={invite.id} className={styles['row']}>
          <div className={styles['main']}>
            <div className={styles['title-row']}>
              <span className={styles['title']}>{invite.title}</span>
              {invite.status === undefined ? null : (
                <Badge {...(invite.status.tone === undefined ? {} : { tone: invite.status.tone })}>
                  {invite.status.label}
                </Badge>
              )}
            </div>
            {invite.detail === undefined ? null : <span className={styles['detail']}>{invite.detail}</span>}
            {invite.meta === undefined ? null : <MetaLine separator="none" items={invite.meta} />}
          </div>
          {actions === undefined ? null : (
            <ActionBar actions={actions(invite)} label={invite.title as CopyText} align="end" />
          )}
        </li>
      ))}
    </ul>
  );
}
