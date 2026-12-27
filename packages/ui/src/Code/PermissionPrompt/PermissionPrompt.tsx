/**
 * PermissionPrompt — the agent asks before it acts (a `permission_request` part; props: ../../types.ts). Built on the
 * approval card (packages/ui/src/Approval): the part is read as an approval request (`permissionAsApproval`), drawn with the
 * `permission` preset through useApproval and ApprovalCard.Frame / Actions, with the coding agent's own head row
 * (PartCardHeader): the question in words ("The agent wants to run a command"), the target in the mono face, the tool
 * and where it runs, the session's PermissionModeBadge, then one button per offered answer, in the order the part
 * lists them ("Allow once", "Allow for this session (pnpm test:*)", "Deny"). Once answered it says what the user
 * chose instead.
 *
 * A new pending prompt is announced politely (once per request, even if the reply's row is virtualized away and back);
 * focus stays where the user is (a prompt never takes it). Keyboard: Tab reaches the answers like any buttons.
 */
import { useEffect, useMemo } from 'react';
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type {
  PermissionDecision,
  PermissionRequestPart,
  PermissionRequestStatus,
} from '../../contract/app-contract.generated.ts';
import type {
  ApprovalActionKind,
  MetaItem,
  PermissionPromptProps,
  StatusSpec,
  Tone,
  UseApprovalOptions,
} from '../../types.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { ApprovalCard } from '../../Approval/ApprovalCard/parts.ts';
import { ApprovalProvider } from '../../Approval/ApprovalProvider.tsx';
import { extendApprovalRegistry, useApprovalRegistry } from '../../Approval/registry.ts';
import { useApproval } from '../../Approval/useApproval.ts';
import { MetaLine } from '../../MetaLine/MetaLine.tsx';
import { Text } from '../../Text/Text.tsx';
import { PartCardHeader } from '../PartCard/PartCard.tsx';
import { PermissionModeBadge } from '../PermissionModeBadge/PermissionModeBadge.tsx';
import { permissionAsApproval } from './as-approval.ts';
import styles from './PermissionPrompt.module.css';

const TONES: Readonly<Record<PermissionRequestStatus, Tone>> = {
  pending: 'accent',
  allowed: 'success',
  denied: 'neutral',
  expired: 'neutral',
};

/** Requests already announced (module scope: a remounted row must not announce again). */
const announced = new Set<string>();

function decisionLabel(decision: PermissionDecision, rule: string, plan = false): CopyText {
  // A plan to approve (a Claude Code session's `ExitPlanMode`): Approve plan, Keep planning.
  if (plan && decision !== 'allow_session') return t(`ui.code.parts.permission.plan.decision.${decision}`);
  return decision === 'allow_session'
    ? t('ui.code.parts.permission.decision.allow_session', { rule })
    : t(`ui.code.parts.permission.decision.${decision}`);
}

function answeredLabel(decision: PermissionDecision, rule: string, plan = false): CopyText {
  if (plan && decision !== 'allow_session') return t(`ui.code.parts.permission.plan.answered.${decision}`);
  return decision === 'allow_session'
    ? t('ui.code.parts.permission.answered.allow_session', { rule })
    : t(`ui.code.parts.permission.answered.${decision}`);
}

function facts(part: PermissionRequestPart): MetaItem[] {
  return [
    { id: 'tool', label: t('ui.code.parts.permission.tool', { tool: part.tool }), mono: true },
    ...(part.cwd === null ? [] : [{ id: 'cwd', label: t('ui.code.parts.permission.cwd', { cwd: part.cwd }) }]),
  ];
}

/** The answers' buttons: words with the session rule, Allow once as the primary. */
function permissionActions(rule: string, plan: boolean): Readonly<Record<string, ApprovalActionKind>> {
  return {
    allow_once: { variant: 'primary', label: () => decisionLabel('allow_once', rule, plan) },
    allow_session: { variant: 'secondary', label: () => decisionLabel('allow_session', rule, plan) },
    deny: { variant: 'secondary', label: () => decisionLabel('deny', rule, plan) },
  };
}

function Prompt({ part, onAction, busy = false, mode }: PermissionPromptProps) {
  const request = useMemo(() => permissionAsApproval(part), [part]);
  const onDecision: UseApprovalOptions['onDecision'] =
    onAction === undefined
      ? undefined
      : (draft) => {
          onAction({ kind: 'permission', requestId: part.id, decision: draft.actionId as PermissionDecision });
        };
  const approval = useApproval({
    request,
    preset: 'permission',
    overrides: { kind: () => t('ui.code.parts.kind.permission_request'), announce: false },
    busy,
    ...(onDecision === undefined ? {} : { onDecision }),
  });
  const status: StatusSpec = { tone: TONES[part.status], label: t(`ui.code.parts.permission.status.${part.status}`) };
  return (
    <ApprovalCard.Frame approval={approval} compact>
      <PartCardHeader
        icon="permissionAsk"
        kind={t('ui.code.parts.kind.permission_request')}
        subject={part.target}
        mono
        status={status}
      />
      <MetaLine items={facts(part)} />
      <div className={styles['question']}>
        <Text as="p" size="sm">
          {part.plan === undefined
            ? t(`ui.code.parts.permission.question.${part.action}`)
            : t('ui.code.parts.permission.plan.question')}
        </Text>
        {mode === undefined ? null : <PermissionModeBadge mode={mode} />}
      </div>
      {part.plan === undefined ? null : (
        <div className={styles['plan']} role="region" aria-label={t('ui.code.parts.permission.plan.label')}>
          {part.plan}
        </div>
      )}
      {part.reason === undefined || part.reason === '' ? null : (
        <Text as="p" size="sm" tone="muted">
          {t('ui.code.parts.permission.reason', { reason: part.reason })}
        </Text>
      )}
      {part.status === 'expired' ? (
        <Text as="p" size="sm" tone="muted">
          {t('ui.code.parts.permission.expired')}
        </Text>
      ) : null}
      {part.decision === null ? null : (
        <Text as="p" size="sm" tone="muted">
          {answeredLabel(part.decision, part.sessionRule, part.plan !== undefined)}
        </Text>
      )}
      {part.status === 'expired' ? null : <ApprovalCard.Actions approval={approval} />}
    </ApprovalCard.Frame>
  );
}

export function PermissionPrompt(props: PermissionPromptProps) {
  const { part } = props;
  const announce = useAnnounce();
  const base = useApprovalRegistry();
  const plan = part.plan !== undefined;
  const registry = useMemo(
    () => extendApprovalRegistry(base, { actions: permissionActions(part.sessionRule, plan) }),
    [base, part.sessionRule, plan],
  );
  const pending = part.status === 'pending';
  const question = plan
    ? t('ui.code.parts.permission.plan.question')
    : t(`ui.code.parts.permission.question.${part.action}`);

  useEffect(() => {
    if (!pending || announced.has(part.id)) return;
    announced.add(part.id);
    announce(t('ui.code.parts.permission.announce', { question }));
  }, [announce, part.id, pending, question]);

  return (
    <ApprovalProvider registry={registry}>
      <Prompt {...props} />
    </ApprovalProvider>
  );
}
