/**
 * The cards of the steps that wait on the person, in every chat (2026-12-11): a review hunk (its lines, Accept / Reject
 * while its file's edit waits), a command handed back (the kit's HandBackCard: Run runs exactly it), and a plan step
 * (its title, status and files, and Go to plan). Only the phone's timeline drew them before
 * (../phone/PhoneStepCards.tsx); the desk drew nothing for these kinds. Now the one chat's transcript draws them
 * wherever it is (./OneChatTranscript.tsx provides their host).
 *
 * The renderers are module-level components reading the host from context, so a card keeps its own state (a hand-back
 * that ran) while the chat's edits and busy parts change.
 */
import { createContext, createElement, use, useMemo } from 'react';
import type { AgentPart } from '../../../../api/contract/index.ts';
import type { AgentPartRenderers } from '@cuckcode/ui';
import type { AgentController } from '../../state/agent.ts';
import { partsOfType } from '../../state/part-index.ts';
import { useAgentState } from '../../state/workspace.ts';
import { PhoneStepCard, type PhoneStepCardsHost } from '../phone/PhoneStepCards.tsx';

/** What the step cards act through: the chat's edits, its busy parts, its edit decision and its plan's place. */
export const StepCardHostContext = createContext<PhoneStepCardsHost | null>(null);

function StepCard({ part }: { readonly part: AgentPart }) {
  const host = use(StepCardHostContext);
  return host === null ? null : createElement(PhoneStepCard, { part, host });
}

export const STEP_CARD_RENDERERS: Pick<Partial<AgentPartRenderers>, 'review_hunk' | 'hand_back' | 'plan_step'> = {
  review_hunk: StepCard,
  hand_back: StepCard,
  plan_step: StepCard,
};

/** The step cards' host for `agent`'s chat; `onOpenPlan` absent: no Go to plan (a chat with no plan view). */
export function useStepCardHost(agent: AgentController, onOpenPlan: (() => void) | undefined): PhoneStepCardsHost {
  const state = useAgentState(agent);
  // A hunk's buttons show while its file's edit waits; each decides that one hunk (`agent.act({ kind: 'review' })`).
  const edits = useMemo(() => state.messages.flatMap((message) => partsOfType(message, 'file_edit')), [state.messages]);
  const { busyIds } = state;
  return useMemo(
    () => ({
      edits,
      busyIds,
      onReview: (partId, verdict, comment) =>
        void agent.act({ kind: 'review', partId, verdict, ...(comment === undefined ? {} : { comment }) }),
      ...(onOpenPlan === undefined ? {} : { onOpenPlan }),
    }),
    [agent, edits, busyIds, onOpenPlan],
  );
}
