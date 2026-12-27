/**
 * The chat open in the Code tab right now, for the chat strip (./CodeChatStrip.tsx) that sits outside every page:
 * a project's workspace publishes the session its agent has open (`useOpenChatPublisher`), a projectless chat is its
 * `?chat=` param. One value per tab, gone when the workspace goes.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { selectSessionId, useAgentSelector } from '../../state/workspace.ts';
import type { AgentController } from '../../state/agent.ts';

let open: string | null = null;
const listeners = new Set<() => void>();

function set(next: string | null): void {
  if (next === open) return;
  open = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The session a workspace has open (null: none, or no workspace). */
export function useOpenWorkspaceChat(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => open,
    () => null,
  );
}

/** A project's workspace: publishes the session its agent has open while it is mounted. */
export function useOpenChatPublisher(agent: AgentController): void {
  const sessionId = useAgentSelector(agent, selectSessionId);
  useEffect(() => {
    set(sessionId);
  }, [sessionId]);
  useEffect(
    () => () => {
      set(null);
    },
    [],
  );
}
