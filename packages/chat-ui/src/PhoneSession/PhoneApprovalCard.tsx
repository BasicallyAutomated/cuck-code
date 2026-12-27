/**
 * PhoneApprovalCard — what waits for the person, as a large card for one thumb (A2.38): a permission request (what, on
 * what, where; Allow once, Allow for this session, Deny) or a proposed edit (its file and summary; See the change,
 * Accept, Reject). Every button is a full-width large control, at least a touch target tall. A subagent's request
 * names who asked.
 */
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { Text } from '@cuckcode/ui/internal/Text/Text.tsx';
import type { AgentPart, AgentPartAction } from '../types.ts';
import styles from './PhoneSession.module.css';

export interface PhoneApprovalCardProps {
  readonly part: Extract<AgentPart, { type: 'permission_request' | 'file_edit' }>;
  readonly onAction: (action: AgentPartAction) => void;
  /** Opens the edit's file in the one-file diff (proposed edits only). */
  readonly onViewDiff?: (path: string) => void;
  /** The subagent that asked, when one did. */
  readonly askedBy?: string | null;
  readonly busy?: boolean;
}

const DECISION_LABEL = {
  allow_once: 'ui.chat.phone.approval.allowOnce',
  allow_session: 'ui.chat.phone.approval.allowSession',
  deny: 'ui.chat.phone.approval.deny',
} as const;

export function PhoneApprovalCard({
  part,
  onAction,
  onViewDiff,
  askedBy = null,
  busy = false,
}: PhoneApprovalCardProps) {
  const t = useCopy();
  const asked =
    askedBy === null ? null : (
      <Text size="sm" tone="muted">
        {t('ui.chat.crew.askedBy', { title: askedBy })}
      </Text>
    );
  if (part.type === 'permission_request') {
    return (
      <article className={styles['approval']} data-ui="phone-approval" aria-labelledby={`approval-${part.id}`}>
        <div className={styles['approval-head']}>
          <Icon name="permissionAsk" />
          <Text as="strong" weight="semibold">
            <span id={`approval-${part.id}`}>{t(`ui.chat.phone.approval.${part.action}`)}</span>
          </Text>
        </div>
        {asked}
        <Text as="p" mono>
          {part.target}
        </Text>
        {part.cwd === null ? null : (
          <Text as="p" size="sm" tone="muted">
            {t('ui.chat.phone.approval.where', { cwd: part.cwd })}
          </Text>
        )}
        <div className={styles['approval-actions']}>
          {part.options.map((decision) => (
            <Button
              key={decision}
              size="lg"
              variant={decision === 'deny' ? 'secondary' : decision === 'allow_once' ? 'primary' : 'secondary'}
              disabled={busy}
              onClick={() => {
                onAction({ kind: 'permission', requestId: part.id, decision });
              }}
            >
              {t(DECISION_LABEL[decision])}
            </Button>
          ))}
        </div>
      </article>
    );
  }
  return (
    <article className={styles['approval']} data-ui="phone-approval" aria-labelledby={`approval-${part.id}`}>
      <div className={styles['approval-head']}>
        <Icon name="diff" />
        <Text as="strong" weight="semibold">
          <span id={`approval-${part.id}`}>{t('ui.chat.phone.approval.edit')}</span>
        </Text>
      </div>
      {asked}
      <Text as="p" mono>
        {part.path}
      </Text>
      {part.summary === '' ? null : <Text as="p">{part.summary}</Text>}
      <div className={styles['approval-actions']}>
        {onViewDiff === undefined ? null : (
          <Button
            size="lg"
            variant="secondary"
            icon="diff"
            onClick={() => {
              onViewDiff(part.path);
            }}
          >
            {t('ui.chat.phone.approval.viewDiff')}
          </Button>
        )}
        <Button
          size="lg"
          variant="primary"
          disabled={busy}
          onClick={() => {
            onAction({ kind: 'edit', editId: part.id, decision: 'accept' });
          }}
        >
          {t('ui.chat.phone.approval.accept')}
        </Button>
        <Button
          size="lg"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            onAction({ kind: 'edit', editId: part.id, decision: 'reject' });
          }}
        >
          {t('ui.chat.phone.approval.reject')}
        </Button>
      </div>
    </article>
  );
}
