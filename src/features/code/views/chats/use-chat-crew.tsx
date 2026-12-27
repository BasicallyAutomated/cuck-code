/**
 * A chat's crew (A2.7, parent by request A5.63; the Chat tab's crew sheet, kept on the one chat): a reply's "Started 2
 * subagents" chip and each subagent's result card in the transcript, and the crew sheet they open, with every crew
 * card (a named worker's model, rounds, escalation, tokens and cost) and the savings line. The chat IS its session, so
 * its crew is that session's, read through the shared sessions transport (src/app/code/session-crew.ts).
 *
 * Nothing is asked until a chip or a card is pressed: then the crew loads, and stays live (`code.crew`) while the sheet
 * is open. A chat with no subagents draws nothing and sends nothing. A chat shows no subagent transcript (that is a
 * project's), so the sheet's cards have no Open.
 */
import { createElement, useMemo, useState, type ReactNode } from 'react';
import { CrewPanel, SubagentResultCard, SubagentStartedChip } from '@cuckcode/chat-ui';
import { Sheet, StateView, type AgentPartRenderers } from '@cuckcode/ui';
import { useSessionCrew } from '../../../../app/code/session-crew.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';

export interface ChatCrew {
  /** The crew's two part cards, for the chat's AgentPartsProvider (`renderers`). */
  readonly renderers: Required<Pick<AgentPartRenderers, 'subagent_started' | 'subagent_result'>>;
  /** The crew sheet (rendered once, beside the transcript). */
  readonly layer: ReactNode;
  /** Opens or closes the sheet (the chat's agent's `show_panel`: ../../state/panel-requests.ts). */
  readonly setOpen: (open: boolean) => void;
}

export function useChatCrew(sessionId: string | null): ChatCrew {
  const { api } = useServices();
  const t = useCopy();
  const [open, setOpen] = useState(false);
  const crew = useSessionCrew(api, open ? sessionId : null);

  const renderers = useMemo<ChatCrew['renderers']>(() => {
    const show = (): void => {
      setOpen(true);
    };
    return {
      subagent_started: ({ part }) => createElement(SubagentStartedChip, { part, onOpen: show }),
      subagent_result: ({ part }) => createElement(SubagentResultCard, { part, onOpen: show }),
    };
  }, []);

  const layer =
    open && sessionId !== null ? (
      <Sheet open onOpenChange={setOpen} title={t('ui.chat.crew.label')} edge="bottom">
        <StateView
          state={crew.state}
          label={t('ui.chat.crew.label')}
          errorTitle={t('code.crew.failed')}
          isEmpty={(snapshot) => snapshot.members.length === 0}
          empty={{ icon: 'agent', title: t('ui.chat.crew.empty') }}
        >
          {(snapshot) => (
            <CrewPanel variant="inline" summary snapshot={snapshot} onAction={crew.act} busyIds={crew.busyIds} />
          )}
        </StateView>
      </Sheet>
    ) : null;

  return { renderers, layer, setOpen };
}
