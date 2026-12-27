/**
 * An agent session's crew from the sessions transport (A2.7): `listCodeSubagents` when the session (or the
 * connection) comes back, `code.crew` realtime events as it changes, and a crew card's pause, resume or stop through
 * `actOnCodeSubagent`. Server-hosted sessions only (a local session's crew is the local engine's). The Code tab's crew
 * bar reads it when no host supplies `CodeCrewContext` (the Chat tab's own crew sheet retired with its old assistant
 * view, one chat step 17: its chats are the Code tab's). Nothing is asked while the session id is null.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CrewSnapshot } from '@cuckcode/chat-ui';
import type { AsyncState } from '@cuckcode/ui';
import { toAsyncState } from '../shell/async-state.ts';
import type { ApiClient } from '../../api/index.ts';
import type { AgentPartAction, SubagentList, SubagentNode } from '../../api/contract/index.ts';

/**
 * The contract's list as the crew bar reads it (the spend rolled up over the top of the tree, and the parent-by-request
 * savings line when the session named a worker).
 */
export function crewSnapshotFromList(list: SubagentList): CrewSnapshot {
  const tops = list.data.filter((node) => node.parentId === null);
  const priced = tops.every((node) => node.costUsd !== null);
  return {
    members: list.data,
    costUsd: priced ? tops.reduce((sum, node) => sum + (node.costUsd ?? 0), 0) : null,
    allowed: list.allowed,
    workerSpend: list.workerSpend,
  };
}

/**
 * One acted-on card back into the list (the next `code.crew` event carries the rest). Only when no `code.crew` event
 * arrived while the action was in flight: the answer describes the card as the action left it, and an event that
 * overtook it (resuming lets a subagent finish at once, and its `done` can arrive before the answer) is newer.
 */
function replaced(list: SubagentList, node: SubagentNode): SubagentList {
  return { ...list, data: list.data.map((entry) => (entry.subagentId === node.subagentId ? node : entry)) };
}

export interface SessionCrew {
  readonly snapshot: CrewSnapshot | null;
  /**
   * The same crew as a section's state, for a host that shows its four states (the chat's crew sheet): loading until
   * the first list for this session arrives, an error (with a retry) when it could not load and none came since.
   */
  readonly state: AsyncState<CrewSnapshot>;
  readonly act: (action: Extract<AgentPartAction, { kind: 'subagent' }>) => void;
  readonly busyIds: ReadonlySet<string>;
}

export function useSessionCrew(api: ApiClient, sessionId: string | null): SessionCrew {
  const [list, setList] = useState<{ readonly sessionId: string; readonly list: SubagentList } | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<{ readonly sessionId: string; readonly error: unknown } | null>(null);
  /** Bumped by a retry: the effect loads again. */
  const [attempt, setAttempt] = useState(0);
  /** How many lists arrived (loads, `code.crew` events): an action's answer never overwrites a newer one. */
  const arrivals = useRef(0);

  useEffect(() => {
    if (sessionId === null) return;
    const controller = new AbortController();
    const load = (): void => {
      api.listCodeSubagents(sessionId, { signal: controller.signal }).then(
        (loaded) => {
          arrivals.current += 1;
          setList({ sessionId, list: loaded });
        },
        (error: unknown) => {
          // No crew to show (an older server, a session gone): the bar draws nothing, a sheet says it failed.
          if (!controller.signal.aborted) setFailed({ sessionId, error });
        },
      );
    };
    load();
    const off = api.subscribe((event) => {
      if (event.type === 'code.crew' && event.sessionId === sessionId) {
        arrivals.current += 1;
        setList({ sessionId, list: event.crew });
      } else if (event.type === 'realtime.resync') load();
    });
    return () => {
      controller.abort();
      off();
    };
  }, [api, sessionId, attempt]);

  const act = useCallback(
    (action: Extract<AgentPartAction, { kind: 'subagent' }>) => {
      if (sessionId === null) return;
      setBusy((ids) => new Set([...ids, action.subagentId]));
      const before = arrivals.current;
      api
        .actOnCodeSubagent(sessionId, action.subagentId, { op: action.op })
        .then(
          (node) => {
            if (arrivals.current !== before) return;
            setList((current) =>
              current?.sessionId === sessionId ? { sessionId, list: replaced(current.list, node) } : current,
            );
          },
          () => undefined, // it ended meanwhile: the next `code.crew` event says how
        )
        .finally(() => {
          setBusy((ids) => new Set([...ids].filter((id) => id !== action.subagentId)));
        });
    },
    [api, sessionId],
  );

  const current = list !== null && list.sessionId === sessionId ? list.list : null;
  const snapshot = current === null ? null : crewSnapshotFromList(current);
  const failure = failed !== null && failed.sessionId === sessionId ? failed : null;
  const state = toAsyncState(
    { status: failure === null ? 'pending' : 'error', data: snapshot ?? undefined, error: failure?.error },
    () => {
      setFailed(null);
      setAttempt((count) => count + 1);
    },
  );
  return { snapshot, state, act, busyIds: busy };
}
