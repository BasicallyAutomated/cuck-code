/**
 * ApprovalCard — the approval card's parts (props: ../../types.ts), each reading a useApproval controller or the
 * request. ActionApprovalCard puts them in order; a team composes its own card from them (PermissionPrompt does).
 *
 *  - Frame: a `role="group"` named "{kind}: {title}"; while pending, the accent edge (the danger edge for a
 *    destructive preset); the status lives in words in the Header, never in colour alone.
 *  - Header: icon, kind, title; who asks (and on which model), the tool, the run, who it is for, when; the risk, a
 *    dry-run badge, the status word; the reason.
 *  - Preview: the registry's preview for `preview.kind` (key-value when the kind is unknown or its data malformed).
 *  - Fields: the edit form (each field by the registry's widget), its problems, Undo edits.
 *  - Comment: the comment box, saying when it is required and why.
 *  - Actions: the buttons (or the choices, or the steps' Back / Next), a typed or held confirmation, Try again.
 *  - Status: who decided and how (edited, the scope, a policy, a grant, expiry) and the comment.
 *  - Result: the execution (running, done with its result, failed with its error).
 *  - Timer: the countdown to `expiresAt` and what happens then; one polite announcement a minute before.
 *
 * Keyboard: everything is a native control in reading order; the card binds no keys (the approvals center does:
 * the buttons show their shortcut as a hint).
 */
import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { ApprovalRequest } from '../../contract/app-contract.generated.ts';
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type {
  ActionSpec,
  ApprovalButton,
  ApprovalCardActionsProps,
  ApprovalCardCommentProps,
  ApprovalCardFieldsProps,
  ApprovalCardFrameProps,
  ApprovalCardHeaderProps,
  ApprovalCardPreviewProps,
  ApprovalCardResultProps,
  ApprovalCardStatusProps,
  ApprovalCardTimerProps,
  ApprovalController,
  MetaItem,
} from '../../types.ts';
import { ActionBar } from '../../ActionBar/ActionBar.tsx';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { Button } from '../../Button/Button.tsx';
import { Callout } from '../../Callout/Callout.tsx';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import { MetaLine } from '../../MetaLine/MetaLine.tsx';
import { Pressable } from '../../primitives/Pressable.tsx';
import { ProgressBar } from '../../ProgressBar/ProgressBar.tsx';
import { RadioGroup } from '../../RadioGroup/RadioGroup.tsx';
import { StatusIndicator } from '../../StatusIndicator/StatusIndicator.tsx';
import { Text } from '../../Text/Text.tsx';
import { TextArea } from '../../TextArea/TextArea.tsx';
import { TextField } from '../../TextField/TextField.tsx';
import { fieldWidgetKey, previewKindFor, riskLevelFor, statusLabelFor, useApprovalRegistry } from '../registry.ts';
import { dataText } from '../text.ts';
import { approvalCardName, formatRemaining } from './format.ts';
import styles from './ApprovalCard.module.css';

const HOLD_MS = 1200;
const MINUTE_MS = 60_000;

/* ── Frame ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

export function ApprovalCardFrame({ approval, compact = false, children }: ApprovalCardFrameProps) {
  const { preset, request, pending, phase } = approval;
  return (
    <div
      role="group"
      aria-label={approvalCardName(preset.kind(), request.title)}
      className={cx(
        styles['card'],
        compact && styles['compact'],
        pending && styles[preset.emphasis === 'danger' ? 'danger' : 'attention'],
      )}
      data-ui="approval-card"
      data-status={phase}
      data-preset={preset.id}
      data-emphasis={pending ? preset.emphasis : 'default'}
    >
      {children}
    </div>
  );
}

/* ── Header ────────────────────────────────────────────────────────────────────────────────────────────────────── */

function requesterLabel(request: ApprovalRequest): CopyText {
  const { name, model } = request.requester;
  return model === undefined
    ? t('ui.approval.requester.plain', { name })
    : t('ui.approval.requester.model', { name, model });
}

export function ApprovalCardHeader({
  approval,
  kind,
  title,
  mono = false,
  hideRequester = false,
}: ApprovalCardHeaderProps) {
  const registry = useApprovalRegistry();
  const { request, preset, phase } = approval;
  const icon = preset.icon ?? previewKindFor(registry, request.preview).kind.icon;
  const risk = riskLevelFor(registry, request.risk);
  const status = statusLabelFor(registry, phase);
  const meta: MetaItem[] = [
    ...(hideRequester ? [] : [{ id: 'requester', label: requesterLabel(request) }]),
    { id: 'tool', label: t('ui.approval.tool', { tool: request.tool }), mono: true },
    ...(request.run === null ? [] : [{ id: 'run', label: t('ui.approval.run', { title: request.run.title }) }]),
    ...(request.assignee === null
      ? []
      : [{ id: 'assignee', label: t('ui.approval.assignee', { name: request.assignee.name }) }]),
    { id: 'created', label: t('ui.approval.created'), time: request.createdAt },
  ];
  return (
    <div className={styles['header']}>
      <div className={styles['head-row']}>
        <span className={styles['icon']} aria-hidden="true">
          <Icon name={icon} size="sm" />
        </span>
        <span className={styles['title']}>
          <span className={styles['kind']}>{kind ?? preset.kind()}</span>
          <span className={cx(styles['subject'], mono && styles['mono'])}>{title ?? request.title}</span>
        </span>
        <span className={styles['status']}>
          <StatusIndicator tone={status.tone}>{status.label()}</StatusIndicator>
        </span>
      </div>
      <MetaLine items={meta} />
      <div className={styles['badges']}>
        <Badge tone={risk.tone}>{risk.label()}</Badge>
        {request.mode === 'dry_run' ? <Badge tone="accent">{t('ui.approval.dryRun')}</Badge> : null}
      </div>
      {request.reason === null ? null : (
        <Text as="p" size="sm" tone="muted">
          {t('ui.approval.reason', { reason: request.reason })}
        </Text>
      )}
      {request.mode === 'dry_run' && approval.pending ? (
        <Text as="p" size="xs" tone="muted">
          {t('ui.approval.dryRunNote')}
        </Text>
      ) : null}
    </div>
  );
}

/* ── Preview ───────────────────────────────────────────────────────────────────────────────────────────────────── */

export function ApprovalCardPreview({ request }: ApprovalCardPreviewProps) {
  const registry = useApprovalRegistry();
  const { kind, known } = previewKindFor(registry, request.preview);
  const Component = kind.component;
  return (
    <div role="group" aria-label={t('ui.approval.preview.label')} className={styles['preview']}>
      {known ? null : (
        <Text as="p" size="xs" tone="muted">
          {t('ui.approval.preview.fallback', { kind: request.preview.kind })}
        </Text>
      )}
      <Component data={request.preview.data} request={request} />
    </div>
  );
}

/* ── Fields ────────────────────────────────────────────────────────────────────────────────────────────────────── */

export function ApprovalCardFields({ approval }: ApprovalCardFieldsProps) {
  const registry = useApprovalRegistry();
  const { request, editing, args, problems, interactive, edited } = approval;
  const fields = request.fields;
  if (fields === null || !editing) return null;
  const required = new Set(fields.required ?? []);
  return (
    <div role="group" aria-labelledby={`${request.id}-fields`} className={styles['fields']} data-part="fields">
      <span id={`${request.id}-fields`} className={styles['legend']}>
        {t('ui.approval.fields.label')}
      </span>
      {Object.entries(fields.properties).map(([name, field]) => {
        const Widget = registry.fields[fieldWidgetKey(registry, field)];
        if (Widget === undefined) return null;
        const problem = problems[name];
        return (
          <Widget
            key={name}
            name={name}
            field={field}
            label={dataText(field.title ?? name)}
            value={args[name]}
            onChange={(value) => {
              approval.setArg(name, value);
            }}
            required={required.has(name)}
            disabled={!interactive}
            {...(problem === undefined ? {} : { error: problem })}
          />
        );
      })}
      {edited ? (
        <div className={styles['row']}>
          <Badge tone="accent">{t('ui.approval.fields.edited')}</Badge>
          <Button variant="ghost" size="sm" icon="undo" disabled={!interactive} onClick={approval.resetArgs}>
            {t('ui.approval.action.resetEdits')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/* ── Comment ───────────────────────────────────────────────────────────────────────────────────────────────────── */

export function ApprovalCardComment({ approval }: ApprovalCardCommentProps) {
  if (!approval.commentOpen || !approval.pending) return null;
  // `data-part`: a page's own keys find the box (the center's C focuses it).
  return (
    <div data-part="comment">
      <TextArea
        label={approval.commentRequired ? t('ui.approval.comment.labelRequired') : t('ui.approval.comment.label')}
        description={
          approval.commentRequired ? t('ui.approval.comment.required') : t('ui.approval.comment.description')
        }
        value={approval.comment}
        onChange={approval.setComment}
        rows={3}
        disabled={!approval.interactive}
        {...(approval.commentRequired ? { required: true } : {})}
        {...(approval.commentError === null ? {} : { error: approval.commentError })}
      />
    </div>
  );
}

/* ── Actions ───────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Press and hold to approve; a click (or a screen reader's activation) opens a plain confirm instead. */
function HoldButton({
  label,
  disabled,
  onHeld,
  onClick,
}: {
  readonly label: CopyText;
  readonly disabled: boolean;
  readonly onHeld: () => void;
  readonly onClick: () => void;
}) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);
  const stop = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  useEffect(() => stop, []);
  const start = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled || event.button !== 0) return;
    held.current = false;
    setHolding(true);
    timer.current = setTimeout(() => {
      held.current = true;
      setHolding(false);
      onHeld();
    }, HOLD_MS);
  };
  return (
    <Pressable
      appearance="secondary"
      className={cx(styles['hold'], holding && styles['holding'])}
      disabled={disabled}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onClick={() => {
        if (held.current) {
          held.current = false;
          return;
        }
        onClick();
      }}
      data-ui="approval-hold"
    >
      <span className={styles['hold-fill']} aria-hidden="true" />
      <span className={styles['hold-label']}>{label}</span>
    </Pressable>
  );
}

function Confirmation({ approval }: { readonly approval: ApprovalController }) {
  const id = useId();
  const confirming = approval.confirming;
  const [asked, setAsked] = useState(false);
  if (confirming === null) return null;
  const busy = approval.phase === 'submitting';
  if (confirming.button.confirm === 'typed') {
    return (
      <div className={styles['confirm']}>
        <TextField
          id={`${id}-typed`}
          label={t('ui.approval.confirm.typedLabel', { phrase: confirming.phrase })}
          value={confirming.typed}
          onChange={approval.setConfirmText}
          {...(confirming.typed !== '' && !confirming.ready ? { error: t('ui.approval.confirm.typedMismatch') } : {})}
        />
        <ActionBar
          label={t('ui.approval.actionsLabel', { title: approval.request.title })}
          actions={[
            {
              id: 'confirm',
              label: confirming.button.label,
              variant: 'danger',
              disabled: !confirming.ready || busy,
              loading: busy,
              onSelect: approval.confirm,
            },
            { id: 'cancel', label: t('ui.approval.action.cancel'), disabled: busy, onSelect: approval.cancelConfirm },
          ]}
        />
      </div>
    );
  }
  return (
    <div className={styles['confirm']}>
      <Text as="p" size="sm">
        {asked
          ? t('ui.approval.confirm.holdQuestion', { title: approval.request.title })
          : t('ui.approval.confirm.holdHint')}
      </Text>
      <div className={styles['row']}>
        <HoldButton
          label={t('ui.approval.confirm.hold')}
          disabled={busy}
          onHeld={approval.confirm}
          onClick={() => {
            setAsked(true);
          }}
        />
        {asked ? (
          <Button variant="primary" size="sm" loading={busy} disabled={busy} onClick={approval.confirm}>
            {t('ui.approval.confirm.confirm')}
          </Button>
        ) : null}
        <Button variant="ghost" size="sm" disabled={busy} onClick={approval.cancelConfirm}>
          {t('ui.approval.action.cancel')}
        </Button>
      </div>
    </div>
  );
}

function buttonSpec(approval: ApprovalController, button: ApprovalButton): ActionSpec {
  const sending = approval.phase === 'submitting';
  const sentThis = sending && approval.sent?.actionId === button.action.id && approval.sent.scope === button.scope;
  return {
    id: button.key,
    label: button.label,
    variant: button.variant,
    ...(button.icon === undefined ? {} : { icon: button.icon }),
    ...(approval.interactive ? {} : { disabled: true }),
    ...(sentThis ? { loading: true } : {}),
    onSelect: () => {
      approval.choose(button.key);
    },
  };
}

function editSpec(approval: ApprovalController): ActionSpec[] {
  const { preset, request, editing } = approval;
  if (preset.edit !== 'toggle' || request.fields === null) return [];
  return [
    {
      id: 'edit',
      label: editing ? t('ui.approval.action.editDone') : t('ui.approval.action.edit'),
      icon: 'edit',
      variant: 'ghost',
      ...(approval.interactive ? {} : { disabled: true }),
      onSelect: () => {
        approval.setEditing(!editing);
      },
    },
  ];
}

function Choices({ approval }: { readonly approval: ApprovalController }) {
  const busy = approval.phase === 'submitting';
  return (
    <div className={styles['confirm']}>
      <RadioGroup
        label={t('ui.approval.choice.label')}
        value={approval.choice}
        options={approval.buttons.map((button) => ({
          value: button.key,
          label: button.label,
          ...(approval.interactive ? {} : { disabled: true }),
        }))}
        onChange={approval.setChoice}
        disabled={!approval.interactive}
      />
      <ActionBar
        label={t('ui.approval.actionsLabel', { title: approval.request.title })}
        actions={[
          {
            id: 'confirm-choice',
            label: t('ui.approval.action.confirmChoice'),
            variant: 'primary',
            disabled: !approval.interactive || approval.choice === null,
            loading: busy,
            onSelect: () => {
              if (approval.choice !== null) approval.choose(approval.choice);
            },
          },
          ...editSpec(approval),
        ]}
      />
    </div>
  );
}

function StepNav({ approval }: { readonly approval: ApprovalController }) {
  const { step, steps } = approval;
  const name = steps[step] ?? 'decide';
  const last = step === steps.length - 1;
  return (
    <div className={styles['confirm']}>
      <Text as="p" size="xs" tone="muted">
        {t('ui.approval.steps.label', {
          n: step + 1,
          total: steps.length,
          name: t(`ui.approval.steps.${name}`),
        })}
      </Text>
      {last ? null : (
        <ActionBar
          label={t('ui.approval.actionsLabel', { title: approval.request.title })}
          actions={[
            ...(step === 0
              ? []
              : [
                  {
                    id: 'back',
                    label: t('ui.approval.action.back'),
                    onSelect: () => {
                      approval.setStep(step - 1);
                    },
                  },
                ]),
            {
              id: 'next',
              label: t('ui.approval.action.next'),
              variant: 'primary',
              icon: 'arrowRight',
              onSelect: () => {
                approval.setStep(step + 1);
              },
            },
          ]}
        />
      )}
    </div>
  );
}

export function ApprovalCardActions({ approval }: ApprovalCardActionsProps) {
  const { preset, pending, request } = approval;
  if (!pending) return null;
  const onDecide = approval.interactive || approval.phase === 'submitting' || approval.phase === 'error';
  return (
    <div className={styles['actions']}>
      {approval.error === null ? null : (
        <Callout tone="danger" icon="error" title={t('ui.approval.error.title')}>
          <div className={styles['row']}>
            <Text size="sm">{approval.error}</Text>
            <Button size="sm" icon="regenerate" onClick={approval.retry}>
              {t('ui.approval.action.retry')}
            </Button>
          </div>
        </Callout>
      )}
      {!onDecide ? null : approval.confirming !== null ? (
        <Confirmation approval={approval} />
      ) : preset.layout === 'choice' ? (
        <Choices approval={approval} />
      ) : preset.layout === 'steps' && approval.step < approval.steps.length - 1 ? (
        <StepNav approval={approval} />
      ) : (
        <>
          {preset.layout === 'steps' ? <StepNav approval={approval} /> : null}
          <ActionBar
            label={t('ui.approval.actionsLabel', { title: request.title })}
            actions={[...approval.buttons.map((button) => buttonSpec(approval, button)), ...editSpec(approval)]}
          />
        </>
      )}
    </div>
  );
}

/* ── Status ────────────────────────────────────────────────────────────────────────────────────────────────────── */

function decidedText(request: ApprovalRequest): CopyText | null {
  if (request.status === 'cancelled') return t('ui.approval.decided.cancelled');
  const decision = request.decision;
  if (decision === null) return null;
  const name = decision.decidedBy.name ?? t('ui.approval.decided.someone');
  switch (decision.decidedBy.kind) {
    case 'policy':
      return t('ui.approval.decided.policy');
    case 'grant':
      return t('ui.approval.decided.grant');
    case 'expiry':
      return decision.effect === 'approve'
        ? t('ui.approval.decided.expiredApproved')
        : t('ui.approval.decided.expiredRejected');
    case 'user':
      if (decision.effect === 'reject') return t('ui.approval.decided.rejected', { name });
      return decision.editedArgs === null
        ? t('ui.approval.decided.approved', { name })
        : t('ui.approval.decided.approvedEdited', { name });
  }
}

export function ApprovalCardStatus({ request, text }: ApprovalCardStatusProps) {
  const line = text ?? decidedText(request);
  if (line === null) return null;
  const decision = request.decision;
  const meta: MetaItem[] =
    decision === null
      ? []
      : [
          ...(decision.effect === 'approve' && decision.decidedBy.kind === 'user'
            ? [{ id: 'scope', label: t(`ui.approval.decided.scope.${decision.scope}`) }]
            : []),
          { id: 'at', label: '', time: decision.decidedAt },
        ];
  return (
    <div className={styles['decided']}>
      <Text as="p" size="sm">
        {line}
      </Text>
      {meta.length === 0 ? null : <MetaLine items={meta} />}
      {decision?.comment === null || decision?.comment === undefined ? null : (
        <Text as="p" size="sm" tone="muted">
          {t('ui.approval.decided.comment', { comment: decision.comment })}
        </Text>
      )}
    </div>
  );
}

/* ── Result ────────────────────────────────────────────────────────────────────────────────────────────────────── */

export function ApprovalCardResult({ request }: ApprovalCardResultProps) {
  const execution = request.execution;
  if (execution === null) return null;
  if (execution.status === 'running') {
    return <ProgressBar label={t('ui.approval.result.running')} value={null} size="sm" />;
  }
  const failed = execution.status === 'failed';
  const detail = failed ? execution.error : execution.result;
  return (
    <div className={styles['result']} role="group" aria-label={t('ui.approval.result.output')}>
      <StatusIndicator tone={failed ? 'danger' : 'success'}>
        {failed ? t('ui.approval.result.failed') : t('ui.approval.result.done')}
      </StatusIndicator>
      {detail === null ? null : (
        <Text as="p" size="sm" tone={failed ? 'danger' : 'default'} preserveLines>
          {detail}
        </Text>
      )}
    </div>
  );
}

/* ── Timer ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Requests whose one-minute warning was announced (module scope: a remounted card does not repeat it). */
const warned = new Set<string>();

export function ApprovalCardTimer({ approval }: ApprovalCardTimerProps) {
  const announce = useAnnounce();
  const { remainingMs, request, pending } = approval;
  const lastMinute = remainingMs !== null && remainingMs > 0 && remainingMs <= MINUTE_MS;
  useEffect(() => {
    if (!lastMinute || !pending || warned.has(request.id)) return;
    warned.add(request.id);
    announce(t('ui.approval.timer.announce', { title: request.title }));
  }, [announce, lastMinute, pending, request.id, request.title]);
  if (remainingMs === null || !pending) return null;
  return (
    <div className={cx(styles['timer'], lastMinute && styles['urgent'])}>
      <Icon name="clock" size="sm" />
      <span role="timer" aria-atomic="true">
        {t('ui.approval.timer.expiresIn', { time: formatRemaining(remainingMs) })}
      </span>
      <Text size="xs" tone="muted">
        {t(`ui.approval.timer.onExpiry.${request.expiryAction}`)}
      </Text>
    </div>
  );
}
