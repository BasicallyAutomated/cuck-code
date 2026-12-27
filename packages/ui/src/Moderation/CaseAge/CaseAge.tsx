/**
 * CaseAge — a case's wait against its review deadline: on time ("Due in 5 hr."), due soon (the last half of the
 * window: the warning tone and the clock icon), overdue (the danger tone and the warning icon), or, once closed, when
 * it was reported. The words always say it; tone and icon echo them. The deadline is a `<time>`.
 */
import { useState } from 'react';
import { t } from '../../adapters/strings.ts';
import type { CaseAgeProps, IconName } from '../../types.ts';
import { formatTimeAgo } from '../../Chat/format.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { ageState, type AgeState } from './age.ts';
import styles from './CaseAge.module.css';

const CLASS: Readonly<Record<AgeState, string | undefined>> = {
  onTime: undefined,
  dueSoon: styles['due-soon'],
  overdue: styles['overdue'],
  closed: undefined,
};

const ICON: Readonly<Record<AgeState, IconName>> = {
  onTime: 'clock',
  dueSoon: 'clock',
  overdue: 'warning',
  closed: 'clock',
};

export function CaseAge({ since, dueAt, closed = false, now }: CaseAgeProps) {
  const [mounted] = useState(() => Date.now());
  const at = now ?? mounted;
  const state = ageState(since, dueAt, closed, at);
  const when = formatTimeAgo(closed ? since : dueAt, new Date(at));
  const words =
    state === 'closed'
      ? t('ui.moderation.age.closed', { when })
      : state === 'overdue'
        ? t('ui.moderation.age.overdue', { when })
        : t('ui.moderation.age.due', { when });
  return (
    <span className={cx(styles['age'], CLASS[state])} data-ui="case-age" data-state={state}>
      <span className={styles['icon']}>
        <Icon name={ICON[state]} size="sm" />
      </span>
      <time dateTime={closed ? since : dueAt}>{words}</time>
    </span>
  );
}
