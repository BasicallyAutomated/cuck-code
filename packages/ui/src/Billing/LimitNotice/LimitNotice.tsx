/**
 * LimitNotice — a compact toned strip about a usage limit: the tone's icon, the title and description, an optional
 * UsageBar, and the action (Upgrade) at the end. Spoken once when it appears: politely for a warning, assertively
 * when the limit is reached (the next action will be refused).
 */
import { useEffect } from 'react';
import type { LimitNoticeProps } from '../../types.ts';
import { announce } from '../../Announcer/store.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { UsageBar } from '../UsageBar/UsageBar.tsx';
import styles from './LimitNotice.module.css';

export function LimitNotice({ level, title, description, action, usage }: LimitNoticeProps) {
  useEffect(() => {
    announce(title, level === 'reached' ? 'assertive' : 'polite');
  }, [title, level]);
  return (
    <div className={cx(styles['limit-notice'], styles[level])} data-ui="limit-notice" data-level={level}>
      <span className={styles['icon']}>
        <Icon name={level === 'reached' ? 'error' : 'warning'} size="sm" />
      </span>
      <div className={styles['content']}>
        <p className={styles['title']}>{title}</p>
        {description === undefined ? null : <p className={styles['description']}>{description}</p>}
        {usage === undefined ? null : (
          <UsageBar
            label={usage.label}
            used={usage.used}
            limit={usage.limit}
            level={level}
            {...(usage.valueText === undefined ? {} : { valueText: usage.valueText })}
          />
        )}
      </div>
      {action === undefined ? null : (
        <div className={styles['action']}>
          <ActionBar actions={[{ variant: 'primary', ...action }]} align="end" size="sm" />
        </div>
      )}
    </div>
  );
}
