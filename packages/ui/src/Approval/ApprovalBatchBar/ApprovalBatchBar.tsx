/**
 * ApprovalBatchBar — what to do with the selected requests in the approvals center: how many are selected, Approve
 * the low-risk ones together (only those: the bar says when others are left out), Reject them all, and Clear.
 * Hidden while nothing is selected.
 */
import { t } from '../../adapters/strings.ts';
import type { ActionSpec, ApprovalBatchBarProps } from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { pluralForm } from '../../lib/count.ts';
import { Text } from '../../Text/Text.tsx';
import styles from './ApprovalBatchBar.module.css';

export function ApprovalBatchBar({
  selected,
  approvable,
  onApprove,
  onReject,
  onClear,
  busy = false,
}: ApprovalBatchBarProps) {
  if (selected === 0) return null;
  const actions: ActionSpec[] = [
    ...(onApprove === undefined
      ? []
      : [
          {
            id: 'approve',
            label: t(`ui.approval.batch.approve.${pluralForm(approvable)}`, { count: approvable }),
            icon: 'check' as const,
            variant: 'primary' as const,
            disabled: approvable === 0 || busy,
            loading: busy,
            onSelect: onApprove,
          },
        ]),
    { id: 'reject', label: t('ui.approval.batch.reject'), icon: 'close', disabled: busy, onSelect: onReject },
    { id: 'clear', label: t('ui.approval.batch.clear'), variant: 'ghost', disabled: busy, onSelect: onClear },
  ];
  const note =
    onApprove === undefined
      ? null
      : approvable === 0
        ? t('ui.approval.batch.noneApprovable')
        : approvable < selected
          ? t('ui.approval.batch.someLeftOut')
          : null;
  return (
    <div role="region" aria-label={t('ui.approval.batch.label')} className={styles['bar']} data-ui="approval-batch-bar">
      <Text size="sm" weight="semibold">
        {t(`ui.approval.batch.selected.${pluralForm(selected)}`, { count: selected })}
      </Text>
      <ActionBar label={t('ui.approval.batch.label')} actions={actions} />
      {note === null ? null : (
        <Text as="p" size="xs" tone="muted">
          {note}
        </Text>
      )}
    </div>
  );
}
