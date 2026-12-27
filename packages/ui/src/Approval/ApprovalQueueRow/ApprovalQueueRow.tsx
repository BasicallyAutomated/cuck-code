/**
 * ApprovalQueueRow — one request in the approvals center's list (an `li` inside RowList): a selection box, the title
 * (a button that opens it; the whole row is its target), the risk and dry-run badges, who asks, the tool and the run,
 * how long ago, and the countdown or the status word. `active` marks the keyboard cursor (j / k): the row is
 * highlighted, scrolled into view and `aria-current`.
 */
import { useEffect, useRef } from 'react';
import { t } from '../../adapters/strings.ts';
import type { ApprovalQueueRowProps, MetaItem } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { Checkbox } from '../../Checkbox/Checkbox.tsx';
import { cx } from '../../lib/cx.ts';
import { MetaLine } from '../../MetaLine/MetaLine.tsx';
import { Pressable } from '../../primitives/Pressable.tsx';
import { StatusIndicator } from '../../StatusIndicator/StatusIndicator.tsx';
import { formatRemaining } from '../ApprovalCard/format.ts';
import { riskLevelFor, statusLabelFor, useApprovalRegistry } from '../registry.ts';
import styles from './ApprovalQueueRow.module.css';

export function ApprovalQueueRow({
  request,
  selected = false,
  onSelectedChange,
  active = false,
  onOpen,
  now = Date.now,
}: ApprovalQueueRowProps) {
  const registry = useApprovalRegistry();
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  const risk = riskLevelFor(registry, request.risk);
  const status = statusLabelFor(registry, request.status);
  const expiresAt = request.expiresAt === null ? null : Date.parse(request.expiresAt);
  const remaining =
    request.status === 'pending' && expiresAt !== null && !Number.isNaN(expiresAt)
      ? Math.max(0, expiresAt - now())
      : null;
  const meta: MetaItem[] = [
    {
      id: 'requester',
      label:
        request.requester.model === undefined
          ? t('ui.approval.requester.plain', { name: request.requester.name })
          : t('ui.approval.requester.model', { name: request.requester.name, model: request.requester.model }),
    },
    { id: 'tool', label: request.tool, mono: true },
    ...(request.run === null ? [] : [{ id: 'run', label: t('ui.approval.run', { title: request.run.title }) }]),
    { id: 'age', label: t('ui.approval.queue.age'), time: request.createdAt },
  ];
  return (
    <li
      ref={ref}
      className={cx(styles['row'], active && styles['active'], selected && styles['selected'])}
      data-ui="approval-queue-row"
      data-risk={request.risk}
      {...(active ? { 'aria-current': true } : {})}
    >
      {onSelectedChange === undefined ? null : (
        <span className={styles['check']}>
          <Checkbox
            label={t('ui.approval.queue.select', { title: request.title })}
            hideLabel
            checked={selected}
            onChange={onSelectedChange}
          />
        </span>
      )}
      <span className={styles['body']}>
        <span className={styles['head']}>
          <Pressable appearance="bare" className={styles['open']} onClick={onOpen} data-ui="approval-queue-open">
            {request.title}
          </Pressable>
          <Badge tone={risk.tone}>{risk.label()}</Badge>
          {request.mode === 'dry_run' ? <Badge tone="accent">{t('ui.approval.dryRun')}</Badge> : null}
        </span>
        <MetaLine items={meta} />
      </span>
      <span className={styles['end']}>
        {remaining === null ? (
          <StatusIndicator tone={status.tone}>{status.label()}</StatusIndicator>
        ) : (
          <span className={styles['timer']}>
            {t('ui.approval.timer.expiresIn', { time: formatRemaining(remaining) })}
          </span>
        )}
      </span>
    </li>
  );
}
