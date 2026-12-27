/**
 * The line under a running reply that says what the turn is doing now, with how long it has been at it ("Running npm
 * install… 0:40", "Checking with the reviewer… 0:05", "Waiting for your approval 0:12"), never blank while the turn
 * runs (2026-11-25, the owner read long silences as "stuck"). What it says: ../../state/turn-status.ts. It sits in the
 * reply's footer on the desk, in words only (the reply's mark beside it is the eye that watches: one eye per reply),
 * and above the composer on the phone (`compact`), where no mark is shown, with the watching eye before it.
 *
 * Not a live region: it changes every second, and a screen reader announcing each tick would drown the reply. The
 * reply itself is `aria-busy` while it streams; the status reads in place on demand.
 */
import { useQuery } from '@tanstack/react-query';
import { memo } from 'react';
import { useServices } from '../../../../app/services.ts';
import { useElapsed } from '../../../../app/message-parts/elapsed.ts';
import { useCopy } from '../../../../copy/index.ts';
import { formatClock, SwellIndicator, Text } from '@cuckcode/ui';
import { pendingParts, runningMessage, type AgentController } from '../../state/agent.ts';
import { turnStatusOf, type TurnStatus as Status } from '../../state/turn-status.ts';
import { useAgentState } from '../../state/workspace.ts';

const MS_PER_SECOND = 1000;
/** A started call's line shows only once it has run this long: a fast call never flashes it. */
export const TOOL_LINE_AFTER_MS = 2000;

/** The status line itself, for a status already worked out (the component test draws it directly). */
export const TurnStatusLine = memo(function TurnStatusLine({
  status,
  compact = false,
}: {
  readonly status: Status;
  readonly compact?: boolean;
}) {
  const t = useCopy();
  const elapsed = useElapsed(status.key, status.since ?? undefined) ?? 0;
  const params = {
    elapsed: formatClock(elapsed / MS_PER_SECOND),
    target: status.target,
    tool: status.tool,
  };
  const label =
    status.kind === 'thinking' && status.target !== ''
      ? t('code.agent.status.thinkingTokens', params)
      : status.kind === 'toolRunning'
        ? elapsed >= TOOL_LINE_AFTER_MS
          ? t('turnStatus.toolRunning', params)
          : t('code.agent.status.runningTool', params)
        : t(`code.agent.status.${status.kind}`, params);
  return (
    <span data-turn-status={status.kind}>
      <Text size="sm" tone="muted">
        {compact ? (
          <>
            <SwellIndicator compact /> {label}
          </>
        ) : (
          label
        )}
      </Text>
    </span>
  );
});

/** What the session's running turn is doing (nothing while no turn runs). */
export function TurnStatus({ agent, compact }: { readonly agent: AgentController; readonly compact?: boolean }) {
  const state = useAgentState(agent);
  const { api } = useServices();
  const session = state.session;
  // Who answers (the chat's Harness menu reads the same answer): a turn on Claude Code says when it is starting.
  const runsOn = useQuery({
    queryKey: ['code', 'session-runs-on', session?.id ?? '', false],
    queryFn: ({ signal }) => api.getCodeSessionRunsOn(session?.id ?? '', { signal }),
    enabled: session !== null && session.toolHost === 'server',
    retry: false,
  });
  if (!state.running) return null;
  const status = turnStatusOf({
    message: runningMessage(state),
    activity: state.activity,
    waiting: pendingParts(state).length,
    onClaudeCode: runsOn.data?.engine.kind === 'claude-code',
    reconnecting: state.reconnecting,
  });
  return <TurnStatusLine status={status} {...(compact === undefined ? {} : { compact })} />;
}
