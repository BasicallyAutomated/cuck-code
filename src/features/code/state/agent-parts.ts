/**
 * The AgentPartsProvider value of a workspace: every card's action goes to the agent controller (and from there to
 * `ApiClient.actOnCodePart` or the local host), with the session's mode, the live command output, and the openers
 * (an edit's review tab, a test failure's location), the crew's cards when the session has a crew (A2.7), and the
 * plan's card with its Close plan (../views/plan/PlanCard.tsx).
 */
import { useMemo } from 'react';
import type { AgentPartAction, FileEditPart } from '../../../api/contract/index.ts';
import type { AgentPartsContextValue } from '@cuckcode/ui';
import { useCodeCrew } from '../views/crew/context.ts';
import { crewRenderers } from '../views/crew/renderers.ts';
import { choicePickRenderers } from '../views/choices/pick-renderer.ts';
import { modelRouteRenderers } from '../views/routing/route-renderer.ts';
import { planRenderers } from '../views/plan/plan-renderer.ts';
import { hubCardRenderers } from '../views/hub-cards/renderers.ts';
import { peerMessageRenderers } from '../views/peer-message/peer-message-renderer.ts';
import { steerRenderers } from '../views/steer/steer-renderer.ts';
import { editEntry, selectMode, useAgentSelector, useWorkspace } from './workspace.ts';

/**
 * The cards every chat draws, wherever it sits (the one chat, 2026-12-11): a Choices pick, main-turn Auto's entry, the plan with Close plan, AutoHUB's waiting cards, steers and
 * another chat's message. A chat adds its crew's cards where it has a crew.
 */
export function chatPartRenderers(): NonNullable<AgentPartsContextValue['renderers']> {
  return {
    ...choicePickRenderers(),
    ...modelRouteRenderers(),
    // The session's plan: Close plan while it is open, "Closed" once it is.
    ...planRenderers(),
    // Hub API 2.3: a change proposed in AutoHUB, a Front Pages publish staged there, each waiting for a press.
    ...hubCardRenderers(),
    // A message the person sent while the reply ran, where it landed (steering).
    ...steerRenderers(),
    // A message another of the person's chats sent this one (`send_message`), where the reply read it.
    ...peerMessageRenderers(),
  };
}

/**
 * The value is stable while a turn runs: busy marks and live output are a store (`live`) each card reads for itself
 * (`useAgentPartBusy`, `useCommandOutput`), so a line of command output re-renders its own card, not the transcript.
 */
export function useAgentPartsValue(onOpenDiff?: (part: FileEditPart) => void): AgentPartsContextValue {
  const { agent, editor, openFile } = useWorkspace();
  const mode = useAgentSelector(agent, selectMode) ?? 'ask';
  const live = useMemo(
    () => ({
      subscribe: (listener: () => void) => agent.subscribe(listener),
      isBusy: (partId: string) => agent.state().busyIds.has(partId),
      output: (streamId: string) => agent.state().outputs[streamId],
    }),
    [agent],
  );
  const { open: openEditor } = editor;
  const crew = useCodeCrew();
  const open = crew?.open;
  // A2c.6: the pick on a Choices page draws as a card in the turn it started; main-turn Auto's entry (A2.39) too.
  const renderers = useMemo(
    () => ({ ...chatPartRenderers(), ...(open === undefined ? {} : crewRenderers(open)) }),
    [open],
  );
  return useMemo<AgentPartsContextValue>(
    () => ({
      onAction: (action: AgentPartAction) => {
        void agent.act(action);
      },
      live,
      mode,
      onOpenDiff:
        onOpenDiff ??
        ((part: FileEditPart) => {
          openEditor(editEntry(part.path, part.id));
        }),
      onOpenLocation: (location) => {
        openFile(location.path, {
          line: location.line,
          ...(location.column === undefined ? {} : { column: location.column }),
        });
      },
      renderers,
    }),
    [agent, live, mode, openEditor, openFile, onOpenDiff, renderers],
  );
}
