/**
 * ChangelogList — release notes, newest first (props and when to use it: ../../types.ts): "Mark all as read" above
 * the list while any release is unread, then one ChangelogEntry per release, divided by hairlines.
 */
import { t } from '../../adapters/strings.ts';
import type { ChangelogListProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { ChangelogEntry } from '../ChangelogEntry/ChangelogEntry.tsx';
import styles from './ChangelogList.module.css';

const NONE: readonly string[] = [];

export function ChangelogList({ label, releases, unread = NONE, onMarkAllRead, headingLevel = 3 }: ChangelogListProps) {
  if (releases.length === 0) {
    return (
      <p className={styles['empty']} data-ui="changelog-list">
        {t('ui.help.changelog.empty')}
      </p>
    );
  }
  const anyUnread = releases.some((release) => unread.includes(release.version));
  return (
    <div className={styles['changelog-list']} data-ui="changelog-list">
      {anyUnread && onMarkAllRead !== undefined ? (
        <div className={styles['actions']}>
          <Button variant="secondary" size="sm" icon="checkDouble" onClick={onMarkAllRead}>
            {t('ui.help.changelog.markAllRead')}
          </Button>
        </div>
      ) : null}
      <ul className={styles['list']} aria-label={label}>
        {releases.map((release) => (
          <li key={release.version} className={styles['item']}>
            <ChangelogEntry release={release} unread={unread.includes(release.version)} headingLevel={headingLevel} />
          </li>
        ))}
      </ul>
    </div>
  );
}
