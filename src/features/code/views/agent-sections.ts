/**
 * The agent panel's sections (the chat first, then the registry's `agent` panels): which exist, what each one's badge
 * counts, and the one the person chose last in this session. The chat is always there; the crew and the plan draw
 * nothing until they have something, so they get no tab until then. The lanes' phone openers (Previews, Runs,
 * Network, Data trail: sheet buttons) are the phone workspace's own (./phone), so they get no tab here.
 */
import { useCallback, useEffect, useState } from 'react';
import { STORAGE_KEYS } from '../../../../config/storage-keys.ts';
import { storageGet, storageSet } from '../../../lib/storage.ts';
import { pendingParts, type AgentState } from '../state/agent.ts';
import { planViewOf, knownUnknownsWithTime } from './plan/plan-model.ts';
import type { CrewSnapshot } from '@cuckcode/chat-ui';

export const CHAT_SECTION = 'chat';
export const SESSION_SECTION = 'session';

/** A phone opener's panel id ends with this (the lanes' `phonePanel`). */
export const isPhoneOpener = (id: string): boolean => id.endsWith('-phone');

/** What waits for the person in the chat: pending permission prompts and edits. */
export const chatWaiting = (state: AgentState): number => pendingParts(state).length;

/** Crew members that are running or need the person (working, starting, asking, failed). */
export function crewActive(snapshot: CrewSnapshot | null): number {
  if (snapshot === null) return 0;
  return snapshot.members.filter(
    (member) => member.status === 'working' || member.status === 'waiting_on_you' || member.status === 'failed',
  ).length;
}

/** Whether the plan section has anything to show (a plan, or the not-verified list). */
export function hasPlan(state: Pick<AgentState, 'messages'>): boolean {
  return planViewOf(state) !== null || knownUnknownsWithTime(state) !== null;
}

const key = (sessionId: string): string => `${STORAGE_KEYS.agentSection}.${sessionId}`;

/** The last chosen section of this session, remembered on the device (the chat when none or when it is gone). */
export function useRememberedSection(sessionId: string | null): readonly [string, (next: string) => void] {
  const [chosen, setChosen] = useState<{ readonly id: string | null; readonly section: string }>(() => ({
    id: sessionId,
    section: sessionId === null ? CHAT_SECTION : (storageGet(key(sessionId)) ?? CHAT_SECTION),
  }));
  // A different session: its own remembered section (derived state, no effect).
  if (chosen.id !== sessionId) {
    setChosen({
      id: sessionId,
      section: sessionId === null ? CHAT_SECTION : (storageGet(key(sessionId)) ?? CHAT_SECTION),
    });
  }
  const choose = useCallback(
    (next: string) => {
      setChosen({ id: sessionId, section: next });
      if (sessionId !== null) storageSet(key(sessionId), next);
    },
    [sessionId],
  );
  // A control outside the tabs (the plan card above the composer) opens a section: `openAgentSection`.
  useEffect(() => {
    if (sessionId === null) return undefined;
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ readonly sessionId: string; readonly section: string }>).detail;
      if (detail.sessionId === sessionId) choose(detail.section);
    };
    window.addEventListener(OPEN_SECTION_EVENT, onOpen);
    return () => {
      window.removeEventListener(OPEN_SECTION_EVENT, onOpen);
    };
  }, [sessionId, choose]);
  return [chosen.section, choose];
}

const OPEN_SECTION_EVENT = 'cuck:open-agent-section';

/** Opens one of the session's agent-panel sections (`plan`, `crew`, …) from anywhere on the page. */
export function openAgentSection(sessionId: string, section: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_SECTION_EVENT, { detail: { sessionId, section } }));
}
