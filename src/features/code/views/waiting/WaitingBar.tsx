/**
 * The "waiting for you" status line above the composer, on the desk and on the phone: while a permission card (or an
 * edit) waits it says so in words ("Waiting for your approval: <command>"), how long it has waited, the reviewer's
 * reason when Auto escalated it, and puts Approve, Approve for this session and Deny right there. While Auto's
 * reviewer is still deciding it says that instead of nothing. Everything here is plain state of the agent controller:
 * nothing depends on the hub build, so the hosted app draws it too.
 */
import { useEffect, useRef } from 'react';
import { Button, Callout, Icon, Inline, Stack, Text } from '@cuckcode/ui';
import { t } from '../../../../copy/index.ts';
import type { AgentController } from '../../state/agent.ts';
import { useAgentState } from '../../state/workspace.ts';
import { useWaitedMs, useWaitingAlerts, useWaitingTitle } from './use-waiting.ts';
import { elapsedText, itemTarget, reviewerChecking, revealWaitingCard, waitingItems } from './waiting.ts';
import styles from './waiting.module.css';
import line from '../compact-line.module.css';

export function WaitingBar({
  agent,
  compact = false,
}: {
  readonly agent: AgentController;
  /** One line (a phone): what waits and since when, and Show (the card in the conversation, with its buttons). */
  readonly compact?: boolean;
}) {
  const state = useAgentState(agent);
  const items = waitingItems(state);
  const waited = useWaitedMs(items);
  useWaitingTitle(items.length > 0);
  useWaitingAlerts(items);
  const first = items[0];
  const firstId = first?.id ?? null;
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (firstId === null || shown.current === firstId) return;
    shown.current = firstId;
    // After the card has rendered into the transcript.
    const frame = requestAnimationFrame(() => {
      revealWaitingCard();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [firstId]);

  if (compact) {
    if (first === undefined) {
      if (!reviewerChecking(state)) return null;
      return (
        <div role="status" className={line['line']} data-ui="waiting-reviewer">
          <Icon name="info" />
          <span className={line['words']}>
            <Text size="sm" truncate>
              {t('code.agent.waiting.reviewer')}
            </Text>
          </span>
        </div>
      );
    }
    // The approval card in the conversation is the one place that says what waits (a second line saying it again
    // took a phone's screen from the timeline); the title mark, the alerts and the reveal above still run.
    return null;
  }

  if (first === undefined) {
    if (!reviewerChecking(state)) return null;
    return (
      <div role="status" className={styles['bar']} data-ui="waiting-reviewer">
        <Callout tone="neutral" icon="info">
          {t('code.agent.waiting.reviewer')}
        </Callout>
      </div>
    );
  }

  const busy = state.busyIds.has(first.id);
  const command = itemTarget(first);
  return (
    <section className={styles['bar']} aria-label={t('code.agent.waiting.region')} data-ui="waiting-bar">
      <Callout tone="warning" icon="warning">
        <Stack gap="2">
          <div className={styles['clamp']} title={command}>
            <Text as="p" weight="semibold">
              {t('code.agent.waiting.line', { command })}
            </Text>
          </div>
          <Text as="p" size="sm" tone="muted">
            {t('code.agent.waiting.elapsed', { time: elapsedText(waited.get(first.id) ?? 0) })}
            {items.length > 1 ? ` · ${t('code.agent.waiting.more', { count: items.length - 1 })}` : ''}
          </Text>
          {first.type === 'permission_request' ? (
            <>
              <div className={styles['clamp']} title={first.reason ?? undefined}>
                <Text as="p" size="sm">
                  {first.reason === undefined || first.reason === ''
                    ? t('code.agent.waiting.noReason')
                    : t('code.agent.waiting.reason', { reason: first.reason })}
                </Text>
              </div>
              <Inline gap="2" wrap>
                {first.options.map((decision) => (
                  <Button
                    key={decision}
                    size="sm"
                    variant={decision === 'allow_once' ? 'primary' : 'secondary'}
                    disabled={busy}
                    onClick={() => {
                      void agent.act({ kind: 'permission', requestId: first.id, decision });
                    }}
                  >
                    {decision === 'allow_session'
                      ? t('ui.code.parts.permission.decision.allow_session', { rule: shortRule(first.sessionRule) })
                      : t(`ui.code.parts.permission.decision.${decision}`)}
                  </Button>
                ))}
              </Inline>
            </>
          ) : (
            <Inline gap="2" wrap>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  revealWaitingCard();
                }}
              >
                {t('code.agent.waiting.show')}
              </Button>
            </Inline>
          )}
        </Stack>
      </Callout>
    </section>
  );
}

/** A long session rule (a whole script) is cut to one short line on the button; the card shows it whole. */
function shortRule(rule: string): string {
  const first = rule.split('\n', 1)[0] ?? '';
  return first.length > 40 || first.length < rule.length ? `${first.slice(0, 39)}…` : first;
}
