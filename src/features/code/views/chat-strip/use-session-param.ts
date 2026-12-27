/**
 * `?session=` on an open project (`CODE_SESSION_PARAM`, from the chat strip): the workspace's agent switches to that
 * session at once, also while another is still loading (a reply running in the one open now runs on, as when leaving
 * the page), then the param is cleared. One request per session asked for: a switch that fails leaves the error where the agent shows it.
 */
import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { useUpdateSearchParams } from '../../../../app/url-search.ts';
import { CODE_SESSION_PARAM } from '../../params.ts';
import type { AgentController, AgentState } from '../../state/agent.ts';
import { useAgentSelector } from '../../state/workspace.ts';

const selectReadySession = (state: AgentState): string | null =>
  state.status === 'ready' ? (state.session?.id ?? null) : null;

export function useSessionParam(agent: AgentController): void {
  const [params] = useSearchParams();
  const setParams = useUpdateSearchParams();
  const wanted = params.get(CODE_SESSION_PARAM);
  const ready = useAgentSelector(agent, selectReadySession);
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (wanted === null) return;
    if (ready === wanted) {
      asked.current = null;
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          next.delete(CODE_SESSION_PARAM);
          return next;
        },
        { replace: true },
      );
      return;
    }
    if (asked.current === wanted) return;
    asked.current = wanted;
    void agent.switchTo(wanted);
  }, [agent, wanted, ready, setParams]);
}
