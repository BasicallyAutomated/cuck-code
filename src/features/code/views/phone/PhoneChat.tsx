/**
 * The phone's Chat view: the one chat (2026-12-11), the same conversation and composer as the desk's project chat (../chat/OneChatTranscript.tsx,
 * ../chat/OneChatComposer.tsx): its rows, its cards (a question answered in place, an edit's review, the crew's),
 * thumbs, versions, the options menu with the context meter, files, voice and the one command table. What a phone
 * adds: the Harness row above it (folded away while something waits for the person, so the conversation keeps the
 * room), what waits said in one line, the plan bar's Open going to the More tab, and its terminal taking the whole
 * view while it shows. It had its own timeline before (A2.38), without files, the context meter or the chat's memory.
 */
import { useCallback, useMemo } from 'react';
import type { FileEditPart } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useStyledCopy } from '../../../../app/personalize/naming-style.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useAgentState, useWorkspace } from '../../state/workspace.ts';
import { useAgentPartsValue } from '../../state/agent-parts.ts';
import { OneChatComposer } from '../chat/OneChatComposer.tsx';
import { OneChatTranscript } from '../chat/OneChatTranscript.tsx';
import { useMessageEditing } from '../message-actions/editing-state.ts';
import { waitingItems } from '../waiting/waiting.ts';
import { PlanApprovalBar } from '../plan/PlanApprovalBar.tsx';
import { HarnessMenu } from '../../../../app/code/harness/HarnessMenu.tsx';
import { ClaudeAccountMenu } from '../../../../app/code/harness/ClaudeAccountMenu.tsx';
import { AccountPicksMenu } from '../../../../app/code/harness/AccountPicksMenu.tsx';
import { TerminalModeNotice, TerminalModePane, TerminalModeSwitch } from '../terminal-mode/TerminalMode.tsx';
import { useTerminalMode } from '../terminal-mode/use-terminal-mode.ts';
import { planEnded } from '../plan/plan-close.ts';
import { useClosePlan } from '../plan/useClosePlan.ts';
import { usePlanReview } from '../plan/usePlanReview.ts';
import { useOwnLaneRow } from '../lanes/open-lane.ts';
import codeStyles from '../../code.module.css';
import styles from './phone.module.css';

const NO_REFERENCES: readonly never[] = [];
const nothing = (): void => undefined;

export function PhoneChat({
  onViewDiff,
  onOpenPlan,
}: {
  readonly onViewDiff: (path: string) => void;
  /** The plan's own view (the More tab), for the one-line plan bar's Open. */
  readonly onOpenPlan?: () => void;
}) {
  const t = useCopy();
  const ts = useStyledCopy();
  const { agent, editor, backend } = useWorkspace();
  const state = useAgentState(agent);
  const { api } = useServices();
  // Edit and Resend send your words again from where they were, as on the desk (../message-actions/editing-state.ts).
  const editing = useMessageEditing(agent, state.session?.id ?? null, state.messages, state.running);
  // "Work in its own lane" (../lanes/open-lane.ts): a lane only when the person asks for one.
  const laneRow = useOwnLaneRow(state.session?.toolHost === 'server' ? state.session.id : null, state.running);
  const planReview = usePlanReview();
  const closePlan = useClosePlan(planReview);
  // Terminal mode: the chat in its harness's own terminal (../terminal-mode); its turns come back with a reload.
  const openSessionId = state.session?.id ?? null;
  const reloadChat = useCallback(() => {
    if (openSessionId !== null) void agent.open(openSessionId);
  }, [agent, openSessionId]);
  const terminalMode = useTerminalMode(api, state.session, reloadChat);
  // The desk's cards and their actions (../../state/agent-parts.ts); an edit's review opens the phone's diff view.
  const openDiff = useCallback(
    (part: FileEditPart) => {
      onViewDiff(part.path);
    },
    [onViewDiff],
  );
  const provider = useAgentPartsValue(openDiff);
  const { onOpenDiff, onOpenLocation } = provider;
  const openers = useMemo(
    () => ({
      ...(onOpenDiff === undefined ? {} : { onOpenDiff }),
      ...(onOpenLocation === undefined ? {} : { onOpenLocation }),
    }),
    [onOpenDiff, onOpenLocation],
  );

  const harness =
    state.session?.toolHost !== 'server' ? null : (
      <div className={styles['harness']}>
        <HarnessMenu sessionId={state.session.id} running={state.running || terminalMode.live} />
        <ClaudeAccountMenu sessionId={state.session.id} running={state.running} />
        <AccountPicksMenu sessionId={state.session.id} />
        <TerminalModeSwitch mode={terminalMode} running={state.running} />
      </div>
    );
  // The terminal takes the whole view while it shows (a phone has no room for the composer under it).
  if (terminalMode.showing)
    return (
      <div className={styles['chat']}>
        {harness}
        <TerminalModePane mode={terminalMode} />
      </div>
    );

  return (
    <div className={styles['chat']}>
      {/* While an approval waits the conversation takes the room: the harness and account pickers fold away (2026-12-09). */}
      {waitingItems(state).length > 0 ? null : harness}
      <div className={`${codeStyles['chat'] ?? ''} ${styles['grid'] ?? ''}`}>
        <OneChatTranscript
          agent={agent}
          controls={editing.controls}
          level={3}
          openers={openers}
          {...(provider.renderers === undefined ? {} : { crewRenderers: provider.renderers })}
          {...(onOpenPlan === undefined ? {} : { onOpenPlan })}
          empty={{ title: t('code.agent.empty.title'), description: t('code.agent.empty.description') }}
        />
        <OneChatComposer
          agent={agent}
          backend={backend}
          editing={editing}
          draftScope={backend.projectId}
          label={ts('code.agent.composer')}
          placeholder={ts('code.agent.placeholder')}
          compact
          project={{
            openFiles: () => editor.entries.filter((entry) => entry.kind === 'file').map((entry) => entry.path),
            references: NO_REFERENCES,
            onRemoveReference: nothing,
            onReferencesSent: nothing,
            rows: laneRow,
            closePlan: () => {
              closePlan(planReview.plan !== null && !planEnded(planReview.plan) ? planReview.plan : null);
            },
            notes: (
              <>
                <TerminalModeNotice mode={terminalMode} />
                {/* One line: the plan itself is in More. */}
                <PlanApprovalBar compact {...(onOpenPlan === undefined ? {} : { onGoToPlan: onOpenPlan })} />
              </>
            ),
            // The terminal is the session's one writer while it runs (the server refuses a message meanwhile).
            disabled: terminalMode.live,
          }}
        />
      </div>
    </div>
  );
}
