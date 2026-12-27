/**
 * The timeline's data (A2b.11): the crew of the session the Code tab shows, from `listCodeSubagents` and then each
 * `code.crew` event, folded into a history (./history.ts) so a swimlane keeps when each subagent ran and waited. The
 * clock ticks while anything still runs. Server-hosted sessions only. Registered by ./panel.ts.
 */
import { useEffect, useState } from 'react';
import type { ApiErrorBody } from '../../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { selectSession, useAgentSelector, useWorkspace } from '../../state/workspace.ts';
import { observe, type CrewHistory, type TimelineMember } from './history.ts';
import { Timeline } from './Timeline.tsx';

const TICK_MS = 1000;

interface Crew {
  readonly sessionId: string;
  readonly members: readonly TimelineMember[];
  readonly history: CrewHistory;
}

export function TimelineView() {
  const { api } = useServices();
  const session = useAgentSelector(useWorkspace().agent, selectSession);
  const sessionId = session?.toolHost === 'server' ? session.id : null;
  const [crew, setCrew] = useState<Crew | null>(null);
  const [failed, setFailed] = useState<{ readonly sessionId: string; readonly error: ApiErrorBody } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (sessionId === null) return;
    const controller = new AbortController();
    const fold = (members: readonly TimelineMember[]): void => {
      setCrew((current) => ({
        sessionId,
        members,
        history: observe(current?.sessionId === sessionId ? current.history : new Map(), members, Date.now()),
      }));
    };
    api.listCodeSubagents(sessionId, { signal: controller.signal }).then(
      (list) => {
        setFailed(null);
        fold(list.data);
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setFailed({ sessionId, error: toApiErrorBody(error) });
      },
    );
    const off = api.subscribe((event) => {
      if (event.type === 'code.crew' && event.sessionId === sessionId) fold(event.crew.data);
    });
    return () => {
      controller.abort();
      off();
    };
  }, [api, sessionId, attempt]);

  const mine = crew !== null && crew.sessionId === sessionId ? crew : null;
  const running = mine?.members.some((member) => member.endedAt === null) ?? false;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [running]);

  if (sessionId === null) return <Timeline state={{ kind: 'ready', members: [], history: new Map(), now }} />;
  if (failed !== null && failed.sessionId === sessionId && mine === null) {
    return (
      <Timeline
        state={{
          kind: 'error',
          error: failed.error,
          onRetry: () => {
            setAttempt((n) => n + 1);
          },
        }}
      />
    );
  }
  if (mine === null) return <Timeline state={{ kind: 'loading' }} />;
  return <Timeline state={{ kind: 'ready', members: mine.members, history: mine.history, now }} />;
}
