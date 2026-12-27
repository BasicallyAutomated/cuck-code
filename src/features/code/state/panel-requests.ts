/**
 * The chat's agent opens and closes the page's panels (2026-12-11): its `show_panel` calls (@cuckcode/agent-runtime/panels),
 * read from the conversation. A call the server answered without an error moves the page's panels once, when it
 * arrives; calls already in the history when the chat opens are not replayed (the person's own layout stands).
 * On this app's agent the call is `show_panel`; on Claude Code it is the app's MCP tool (`mcp__app__show_panel`).
 */
import { useEffect, useEffectEvent, useRef } from 'react';
import { CHAT_PANELS, SHOW_PANEL, type ChatPanel } from '@cuckcode/agent-runtime/panels';
import type { Message } from '../../../api/contract/index.ts';
import type { AgentController, AgentState } from './agent.ts';
import { useAgentSelector } from './workspace.ts';

export interface PanelRequest {
  /** The tool call's id. */
  readonly id: string;
  readonly panel: ChatPanel;
  readonly open: boolean;
}

const isShowPanel = (name: string): boolean => name === SHOW_PANEL || name.endsWith(`__${SHOW_PANEL}`);
const isPanel = (value: unknown): value is ChatPanel => (CHAT_PANELS as readonly unknown[]).includes(value);

/** Every `show_panel` call the server answered without an error, in the order made (pure). */
export function panelRequestsOf(messages: readonly Message[]): readonly PanelRequest[] {
  const answered = new Set<string>();
  for (const message of messages)
    for (const part of message.parts ?? [])
      if (part.type === 'tool_result' && !part.isError) answered.add(part.toolCallId);
  const requests: PanelRequest[] = [];
  for (const message of messages)
    for (const part of message.parts ?? []) {
      if (part.type !== 'tool_call' || !isShowPanel(part.name) || !answered.has(part.id)) continue;
      let input: unknown;
      try {
        input = JSON.parse(part.input);
      } catch {
        continue;
      }
      if (typeof input !== 'object' || input === null) continue;
      const { panel, open } = input as { readonly panel?: unknown; readonly open?: unknown };
      if (!isPanel(panel)) continue;
      requests.push({ id: part.id, panel, open: open !== false });
    }
  return requests;
}

interface LastRequests {
  readonly sessionId: string;
  readonly requests: readonly PanelRequest[];
}

/** The newest message's calls once the chat is loaded (its session and messages arrive together, with `ready`). */
const selectLastRequests = (state: AgentState): LastRequests | null =>
  state.status !== 'ready' || state.session === null
    ? null
    : { sessionId: state.session.id, requests: panelRequestsOf(state.messages.slice(-1)) };

const sameRequests = (a: LastRequests | null, b: LastRequests | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.sessionId === b.sessionId &&
    a.requests.length === b.requests.length &&
    a.requests.every((request, index) => request.id === b.requests[index]?.id));

/**
 * Applies each new `show_panel` call of the chat once, as the reply making it arrives (`apply` does nothing for a
 * panel this page has not). The calls already there when a chat loads are taken as seen, and only the newest message
 * is read, so older history loaded later is never replayed; another chat starts over. It re-renders its caller only
 * when the newest message's calls change, never on a streamed word.
 */
export function usePanelRequests(agent: AgentController, apply: (request: PanelRequest) => void): void {
  const last = useAgentSelector(agent, selectLastRequests, sameRequests);
  const seen = useRef<{ readonly sessionId: string; readonly ids: Set<string> } | null>(null);
  const onRequest = useEffectEvent(apply);
  useEffect(() => {
    if (last === null) return;
    if (seen.current?.sessionId !== last.sessionId) {
      seen.current = { sessionId: last.sessionId, ids: new Set(last.requests.map((request) => request.id)) };
      return;
    }
    for (const request of last.requests) {
      if (seen.current.ids.has(request.id)) continue;
      seen.current.ids.add(request.id);
      onRequest(request);
    }
  }, [last]);
}
