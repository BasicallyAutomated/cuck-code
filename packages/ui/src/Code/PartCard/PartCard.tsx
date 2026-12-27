/**
 * PartCard — the frame every agent-part card is built on (props and when to use it: ../../types.ts): a quiet bordered
 * card in a reply, as dense as ToolCallCard beside it. Top to bottom: PartCardHeader (the icon, the kind word, the
 * subject, the status word), a MetaLine of facts, the body, then the ActionBar.
 *
 * It is a `role="group"` named "{kind}: {subject}" ("Edit: src/math.ts"), so a screen reader hears what the actions
 * inside it are about; it has no heading, as a reply's outline belongs to its markdown. ResourceHeader is not used:
 * its icon tile and heading are sized for a card in a grid, too loud for a part inside a message.
 *
 * `attention` (the card waits for the user) draws an accent edge at the inline start; the status word ("Needs your
 * answer") says it in words, so colour never carries it alone.
 */
import { t } from '../../adapters/strings.ts';
import type { PartCardHeaderProps, PartCardProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { MetaLine } from '../../MetaLine/MetaLine.tsx';
import { StatusIndicator } from '../../StatusIndicator/StatusIndicator.tsx';
import { StatusLine } from '../../StatusLine/StatusLine.tsx';
import styles from './PartCard.module.css';

/** The card's head row: icon, kind, subject, and the status word at the end (it wraps under on a narrow reply). */
export function PartCardHeader({ icon, kind, subject, mono = false, status }: PartCardHeaderProps) {
  return (
    <div className={styles['header']} data-ui="part-card-header">
      <span className={styles['icon']} aria-hidden="true">
        <Icon name={icon} size="sm" />
      </span>
      <span className={styles['title']}>
        <span className={styles['kind']}>{kind}</span>
        {subject === undefined || subject === '' ? null : (
          <span className={cx(styles['subject'], mono && styles['mono'])}>{subject}</span>
        )}
      </span>
      {status === undefined || status.progress !== undefined ? null : (
        <span className={styles['status']}>
          <StatusIndicator tone={status.tone}>{status.label}</StatusIndicator>
        </span>
      )}
    </div>
  );
}

export function PartCard({
  icon,
  kind,
  subject,
  mono = false,
  status,
  meta,
  children,
  actions,
  actionsLabel,
  touchActions = false,
  emphasis = 'default',
}: PartCardProps) {
  const name = subject === undefined || subject === '' ? kind : t('ui.code.parts.cardName', { kind, subject });
  return (
    <div
      role="group"
      aria-label={name}
      className={cx(styles['part-card'], emphasis === 'attention' && styles['attention'])}
      data-ui="part-card"
      data-emphasis={emphasis}
    >
      <PartCardHeader
        icon={icon}
        kind={kind}
        mono={mono}
        {...(subject === undefined ? {} : { subject })}
        {...(status === undefined ? {} : { status })}
      />
      {/* A status with progress draws its bar under the head (StatusLine names the bar by the status word). */}
      {status?.progress === undefined ? null : <StatusLine status={status} />}
      {meta === undefined || meta.length === 0 ? null : <MetaLine items={meta} />}
      {children === undefined || children === null ? null : <div className={styles['body']}>{children}</div>}
      {actions === undefined || actions.length === 0 ? null : (
        <ActionBar
          label={actionsLabel ?? t('ui.code.parts.actions', { name })}
          actions={actions}
          touch={touchActions}
        />
      )}
    </div>
  );
}
