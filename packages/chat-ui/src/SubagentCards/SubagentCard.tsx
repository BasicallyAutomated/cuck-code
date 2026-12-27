/**
 * SubagentCard — one subagent on the crew panel (A2.7, A2.33, § Subagents you can see): its role and title, a live
 * "doing now" from its current tool call, its status in words and shape, its progress, elapsed time, spend, model
 * and why that model was picked, its machine, the checks its task's budget planned (A2b.16) and the supervisor's read;
 * and Open, Message, Pause or Resume, Stop. A worker its parent named or escalated to (parent by request, A5.63) says
 * its model and the words it was asked by, its round, its tokens and the escalation that handed it the task (./worker.ts).
 * Indented by its depth in the crew's tree; a branch says how many are below it and whether any wait on you.
 */
import type { CSSProperties } from 'react';
import { useCopy } from '@cuckcode/ui/internal/adapters/strings.ts';
import { Button } from '@cuckcode/ui/internal/Button/Button.tsx';
import { Icon } from '@cuckcode/ui/internal/Icon/Icon.tsx';
import { IconButton } from '@cuckcode/ui/internal/IconButton/IconButton.tsx';
import { StatusIndicator } from '@cuckcode/ui/internal/StatusIndicator/StatusIndicator.tsx';
import { Text } from '@cuckcode/ui/internal/Text/Text.tsx';
import { formatCount, formatNames, pluralForm } from '@cuckcode/ui/internal/Chat/format.ts';
import type { AgentPartAction } from '../types.ts';
import type { CrewRow } from '../CrewTree/crewTree.ts';
import { elapsed, formatUsd } from '../CrewBar/format.ts';
import { ROLE_ICON, STATUS_ICON, STATUS_TONE, SUPERVISOR_TONE, isFinished } from './meta.ts';
import { workerLines } from './worker.ts';
import styles from './SubagentCards.module.css';

export interface SubagentCardProps {
  readonly row: CrewRow;
  /** Pause, resume or stop it (a `subagent` part action). */
  readonly onAction: (action: Extract<AgentPartAction, { kind: 'subagent' }>) => void;
  /**
   * Opens its transcript (beside the parent's on a wide screen, a full sheet on a phone); absent: the host shows no
   * transcript here (an assistant chat's crew sheet), and the button is not drawn.
   */
  readonly onOpen?: (subagentId: string) => void;
  /** Writes to it; absent: the host cannot message subagents, and the button is not drawn. */
  readonly onMessage?: (subagentId: string) => void;
  /** The subagent's id is waiting on an action sent from this card. */
  readonly busy?: boolean;
  readonly now?: Date;
  /** Large controls, a touch target each (the phone's bottom sheet). */
  readonly large?: boolean;
}

export function SubagentCard({
  row,
  onAction,
  onOpen,
  onMessage,
  busy = false,
  now = new Date(),
  large = false,
}: SubagentCardProps) {
  const size = large ? 'lg' : 'md';
  const t = useCopy();
  const { member, depth, descendants, waitingBelow } = row;
  const finished = isFinished(member.status);
  const paused = member.paused === true && !finished;
  const status = paused ? t('ui.chat.crew.status.paused') : t(`ui.chat.crew.status.${member.status}`);
  const time = elapsed(member.startedAt, member.endedAt, now);
  const worker =
    member.worker === null || member.worker === undefined ? null : workerLines(member.worker, member.modelId);
  const facts: string[] = worker === null ? [] : [worker.round];
  if (member.progress !== null && member.progress !== undefined) {
    facts.push(
      t('ui.chat.crew.card.progress', {
        done: formatCount(member.progress.done),
        total: formatCount(member.progress.total),
      }),
    );
  }
  if (time !== null)
    facts.push(finished ? t('ui.chat.crew.card.took', { time }) : t('ui.chat.crew.card.elapsed', { time }));
  if (member.costUsd !== null && member.costUsd !== undefined) {
    facts.push(t('ui.chat.crew.spent', { amount: formatUsd(member.costUsd) }));
  }
  if (worker !== null) facts.push(worker.tokens);
  if (member.machineId !== null && member.machineId !== undefined) {
    facts.push(t('ui.chat.crew.card.machine', { machine: member.machineId }));
  }
  if (member.queuePosition !== null && member.queuePosition !== undefined && !finished) {
    facts.push(t('ui.chat.crew.card.queue', { position: formatCount(member.queuePosition) }));
  }
  // A worker's model line is its parent's choice; the server's reason for it says the same thing, so it is not repeated.
  const model =
    worker !== null
      ? worker.model
      : member.modelId === null
        ? t('ui.chat.crew.card.noModel')
        : member.modelReason === null
          ? t('ui.chat.crew.card.model', { model: member.modelId })
          : t('ui.chat.crew.card.modelWhy', { model: member.modelId, reason: member.modelReason });
  const checks = member.checks ?? null;
  const running =
    checks === null
      ? []
      : checks.checks
          .filter((check) => check.run)
          .map((check) => {
            const name = t(`ui.chat.crew.card.checks.kind.${check.kind}`);
            return check.required ? t('ui.chat.crew.card.checks.required', { kind: name }) : name;
          });
  const checksLine =
    checks === null
      ? null
      : `${
          running.length === 0
            ? t('ui.chat.crew.card.checks.none')
            : t('ui.chat.crew.card.checks.runs', { kinds: formatNames(running) })
        } ${t('ui.chat.crew.separator')} ${t(`ui.chat.crew.card.checks.risk.${checks.risk}`)}`;
  const act = (op: 'pause' | 'resume' | 'stop') => () => {
    onAction({ kind: 'subagent', subagentId: member.subagentId, op });
  };
  return (
    <article
      className={styles['card']}
      style={{ '--_depth': String(depth) } as CSSProperties}
      data-status={member.status}
      data-depth={depth}
      data-large={large ? '' : undefined}
      aria-labelledby={`crew-${member.subagentId}-title`}
      data-ui="subagent-card"
    >
      <header className={styles['head']}>
        <span className={styles['role']} aria-hidden="true">
          <Icon name={ROLE_ICON[member.role]} />
        </span>
        <span className={styles['names']}>
          <Text size="xs" tone="muted">
            {t(`ui.chat.crew.role.${member.role}`)}
          </Text>
          <Text as="strong" weight="semibold" truncate>
            <span id={`crew-${member.subagentId}-title`}>{member.title}</span>
          </Text>
        </span>
        <span className={styles['status']} data-tone={STATUS_TONE[member.status]}>
          <Icon name={paused ? 'pause' : STATUS_ICON[member.status]} />
          <Text size="sm">{status}</Text>
        </span>
      </header>
      {member.doingNow !== null && member.doingNow !== undefined && !finished ? (
        <Text as="p" size="sm" mono truncate>
          {t('ui.chat.crew.card.doingNow', { action: member.doingNow })}
        </Text>
      ) : null}
      {facts.length > 0 ? (
        <Text as="p" size="sm" tone="muted">
          {facts.join(` ${t('ui.chat.crew.separator')} `)}
        </Text>
      ) : null}
      {worker === null ? (
        <Text as="p" size="sm" tone="muted">
          {model}
        </Text>
      ) : (
        <div className={styles['worker']} data-ui="subagent-worker">
          <Text as="p" size="sm" tone="muted">
            {model}
          </Text>
          {worker.escalation === null ? null : (
            <p className={styles['escalation']} data-ui="subagent-escalation">
              <Icon name="arrowUp" />
              <Text size="sm">{worker.escalation}</Text>
            </p>
          )}
        </div>
      )}
      {checksLine === null ? null : (
        <Text as="p" size="sm" tone="muted" data-ui="subagent-checks" data-risk={checks?.risk}>
          {checksLine}
        </Text>
      )}
      {member.supervisor !== null && member.supervisor !== undefined ? (
        <StatusIndicator tone={SUPERVISOR_TONE[member.supervisor]}>
          {t(`ui.chat.crew.card.supervisor.${member.supervisor}`)}
        </StatusIndicator>
      ) : null}
      {descendants > 0 ? (
        <Text as="p" size="sm" tone={waitingBelow > 0 ? 'warning' : 'muted'}>
          {waitingBelow > 0
            ? t(`ui.chat.crew.card.waitingBelow.${pluralForm(waitingBelow)}`, { count: formatCount(waitingBelow) })
            : t(`ui.chat.crew.card.below.${pluralForm(descendants)}`, { count: formatCount(descendants) })}
        </Text>
      ) : null}
      <div className={styles['actions']}>
        {onOpen === undefined ? null : (
          <Button
            variant="secondary"
            size={size}
            icon="expand"
            onClick={() => {
              onOpen(member.subagentId);
            }}
          >
            {t('ui.chat.crew.action.open', { title: member.title })}
          </Button>
        )}
        {onMessage !== undefined && !finished ? (
          <IconButton
            icon="message"
            variant="ghost"
            size={size}
            label={t('ui.chat.crew.action.message', { title: member.title })}
            onClick={() => {
              onMessage(member.subagentId);
            }}
          />
        ) : null}
        {finished ? null : paused ? (
          <IconButton
            icon="play"
            variant="ghost"
            size={size}
            disabled={busy}
            label={t('ui.chat.crew.action.resume', { title: member.title })}
            onClick={act('resume')}
          />
        ) : (
          <IconButton
            icon="pause"
            variant="ghost"
            size={size}
            disabled={busy}
            label={t('ui.chat.crew.action.pause', { title: member.title })}
            onClick={act('pause')}
          />
        )}
        {finished ? null : (
          <IconButton
            icon="stop"
            variant="ghost"
            size={size}
            disabled={busy}
            label={t('ui.chat.crew.action.stop', { title: member.title })}
            onClick={act('stop')}
          />
        )}
      </div>
    </article>
  );
}
