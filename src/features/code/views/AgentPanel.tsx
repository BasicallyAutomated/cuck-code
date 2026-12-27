/**
 * The coding agent's chat (the assistant column; the Agent view on phones): a ChatTranscript (the one transcript engine) of the chat surface's
 * rows (src/app/chat-surface/ChatMessage.tsx: one footer, Retry on a failed reply) — the reply's text through the markdown pipeline (streaming like chat), its agent parts through AgentPartView with
 * real actions from the AgentPartsProvider (accept/reject hunks, allow once/always/deny, restore, stop) — and an
 * AgentComposer whose one options menu (./tools/AgentOptions.tsx, A2.40) holds the model, the effort and the session's
 * permission mode (shown once; the status bar keeps a read-only pill). The local host's own prompts (local mode) follow the turn.
 * The composer's commands come from the one registry (`@cuckcode/ui/commands`): `/stop` (`/safeword`) stops the
 * turn, `/mode <mode>` (`/rules`) switches the mode, `/plan [what]` (`/foreplay`) switches to plan mode and asks
 * for the plan, `/plan done` (`/plan-done`, `/afterglow`) closes it, and `/init` (`/firstdate`) opens the project's
 * `/init` review (server projects); `/loop` (`/edging`)
 * repeats a prompt until its condition holds (A5.5, ./schedules/use-loop.ts); `/model`, `/effort`
 * and a `#` note are the A2.17 entry points (./tools/useComposerTools.ts); any other command is sent to the agent as
 * text.
 * Lanes' `agent` panels (the crew bar, a plan's progress) sit above the transcript, from the panel registry
 * (../panels/registry.ts). A finished reply offers "rewind to before this turn" (A2.16; the chat surface's RewindAction
 * asks what goes back: the conversation, the files, or both, the files only with the turn's checkpoint), and a server
 * session shows its starting context above the composer (./Context.tsx, A2.31). Terminal mode (./terminal-mode,
 * 2026-11-29) swaps the chat for the session's harness's own terminal; while it runs the composer waits.
 */
import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { InitDialog } from './knowledge/InitDialog.tsx';
import { planEnded } from './plan/plan-close.ts';
import { useClosePlan } from './plan/useClosePlan.ts';
import { usePlanReview } from './plan/usePlanReview.ts';
import { useServices } from '../../../app/services.ts';
import { useCopy } from '../../../copy/index.ts';
import { useStyledCopy } from '../../../app/personalize/naming-style.ts';
import { Button, CodePane, ConfirmDialog, ErrorState, IconButton, PanelTabs, Skeleton } from '@cuckcode/ui';
import { useMessageEditing } from './message-actions/editing-state.ts';
import { panelsFor } from '../panels/registry.ts';
import { useShellLayout } from '../../../app/shell/index.ts';
import { useSessionCrew } from '../../../app/code/session-crew.ts';
import { useCodeCrew } from './crew/context.ts';
import {
  CHAT_SECTION,
  SESSION_SECTION,
  chatWaiting,
  crewActive,
  hasPlan,
  isPhoneOpener,
  useRememberedSection,
} from './agent-sections.ts';
import type { CrewSnapshot } from '@cuckcode/chat-ui';
import type { CopyText, PanelTabSpec } from '@cuckcode/ui';
import { useAgentPartsValue } from '../state/agent-parts.ts';
import { OneChatTranscript } from './chat/OneChatTranscript.tsx';
import { OneChatComposer } from './chat/OneChatComposer.tsx';
import { PlanApprovalBar } from './plan/PlanApprovalBar.tsx';
import { openAgentSection } from './agent-sections.ts';
import { useAgentState, useWorkspace } from '../state/workspace.ts';
import styles from '../code.module.css';
import { LaneCard } from './lanes/LaneCard.tsx';
import { useOwnLaneRow } from './lanes/open-lane.ts';
import { RunsOnControl } from './runs-on/RunsOn.tsx';
import { FocusPicker } from './areas/FocusPicker.tsx';
import { SessionPicker } from './sessions/SessionPicker.tsx';
import { OpenSessionPin } from './sessions/OpenSessionPin.tsx';
import { OpenSessionSettings } from './sessions/SessionSettings.tsx';
import { HarnessMenu } from '../../../app/code/harness/HarnessMenu.tsx';
import { ClaudeAccountMenu } from '../../../app/code/harness/ClaudeAccountMenu.tsx';
import { AccountPicksMenu } from '../../../app/code/harness/AccountPicksMenu.tsx';
import { TerminalModeNotice, TerminalModePane, TerminalModeSwitch } from './terminal-mode/TerminalMode.tsx';
import { useTerminalMode } from './terminal-mode/use-terminal-mode.ts';
import { useTestsFirstSwitch } from './tests-first/use-tests-first-switch.ts';
import { previewRefs, usePreviewRefs } from '../state/preview-refs.ts';

/** Close the session (A1.23): it refuses replies and its scratch folder goes. Asks first. */
export function CloseSessionAction({
  onClose,
  disabled,
  labelled = false,
}: {
  readonly onClose: () => Promise<void>;
  readonly disabled: boolean;
  /** Its words beside the icon (the phone's Session view, where it stands alone), not the header's bare icon. */
  readonly labelled?: boolean;
}) {
  const t = useCopy();
  const [open, setOpen] = useState(false);
  const ask = (): void => {
    setOpen(true);
  };
  return (
    <>
      {labelled ? (
        <Button variant="ghost" size="sm" icon="close" disabled={disabled} onClick={ask}>
          {t('code.agent.close.action')}
        </Button>
      ) : (
        <IconButton
          icon="close"
          variant="ghost"
          size="sm"
          label={t('code.agent.close.action')}
          disabled={disabled}
          onClick={ask}
        />
      )}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={t('code.agent.close.title')}
        description={t('code.agent.close.description')}
        confirmLabel={t('code.agent.close.confirm')}
        tone="danger"
        onConfirm={onClose}
      />
    </>
  );
}

/** The crew as the sections' badge reads it (the same source as the crew section: the host's, else the session's). */
function useCrewSnapshot(workspace: ReturnType<typeof useWorkspace>): CrewSnapshot | null {
  const provided = useCodeCrew();
  const { api } = useServices();
  const session = useAgentState(workspace.agent).session;
  const sessionId = provided === null && session?.toolHost === 'server' ? session.id : null;
  const fromSession = useSessionCrew(api, sessionId);
  return provided !== null ? provided.snapshot : sessionId === null ? null : fromSession.snapshot;
}

/** Below this width the section tabs become one drop-down menu (a split column at its narrowest, a phone). */
const NARROW_REM = 26;

/** Whether the element is narrower than `NARROW_REM`, measured live (false until it has been measured). */
function useNarrow(element: HTMLElement | null): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (element === null || typeof ResizeObserver === 'undefined') return;
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const measure = (width: number): void => {
      setNarrow(width > 0 && width < NARROW_REM * rem);
    };
    measure(element.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width !== undefined) measure(width);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [element]);
  return narrow;
}

/**
 * The agent panel's sections: the chat (filling the column) and, beside it as tabs (a drop-down menu when narrow), the
 * lanes' `agent` panels: the crew, the plan, the supervisor, the phone's sheet openers. Each section reads its own
 * slice, so a turn skips them; a badge says what waits (approvals on the chat, running crew on the crew).
 */
function AgentSections({
  workspace,
  sessionId,
  chat,
  sessionSection,
  waiting,
  narrow,
}: {
  readonly workspace: ReturnType<typeof useWorkspace>;
  readonly sessionId: string | null;
  readonly chat: ReactNode;
  /** Where the session runs and what folder it works in (a server session's), or null. */
  readonly sessionSection: ReactNode;
  readonly waiting: number;
  readonly narrow: boolean;
}) {
  const t = useCopy();
  const [section, choose] = useRememberedSection(sessionId);
  const { messages } = useAgentState(workspace.agent);
  const crew = useCrewSnapshot(workspace);
  const crewCount = crewActive(crew);
  const plan = hasPlan({ messages });
  const all = panelsFor('agent', [], workspace);
  const withCount = (label: CopyText, count: number): CopyText =>
    count > 0 ? t('code.agent.tabs.withCount', { label, count }) : label;
  const tabs: PanelTabSpec<string>[] = [
    {
      value: CHAT_SECTION,
      label: t('code.agent.tabs.chat'),
      icon: 'assistant',
      count: waiting,
      countDescription: t('code.agent.tabs.chatCount', { count: waiting }),
      menuLabel: withCount(t('code.agent.tabs.chat'), waiting),
      keepMounted: true,
      panel: chat,
    },
    ...(sessionSection === null
      ? []
      : [
          {
            value: SESSION_SECTION,
            label: t('code.agent.tabs.session'),
            icon: 'settings' as const,
            panel: <div className={styles['agent-section']}>{sessionSection}</div>,
          },
        ]),
    ...all
      .filter(({ id }) => !isPhoneOpener(id))
      .filter(({ id }) => (id === 'crew' ? (crew?.members.length ?? 0) > 0 : id === 'plan' ? plan : true))
      .map(({ id, icon, label, Panel }) => {
        const count = id === 'crew' ? crewCount : 0;
        return {
          value: id,
          label: label(t),
          icon,
          count,
          countDescription: t('code.agent.tabs.crewCount', { count }),
          menuLabel: withCount(label(t), count),
          panel: (
            <div className={styles['agent-section']}>
              <Panel />
            </div>
          ),
        };
      }),
  ];
  // A remembered section that is gone (the crew finished and left) shows the chat, without forgetting the choice.
  const value = tabs.some((tab) => tab.value === section) ? section : CHAT_SECTION;
  const others = tabs.filter((tab) => tab.value !== value).reduce((sum, tab) => sum + (tab.count ?? 0), 0);
  const active = tabs.find((tab) => tab.value === value) ?? tabs[0];
  return (
    <PanelTabs
      label={t('code.agent.tabs.label')}
      value={value}
      tabs={tabs}
      onChange={choose}
      {...(narrow && active !== undefined ? { collapsed: { label: withCount(active.label, others) } } : {})}
    />
  );
}

/**
 * Memoized: the workspace re-renders the IDE around it (git status, the caret, the side bar), and a long chat's panel is
 * not cheap to draw again for nothing. It still follows the agent's state and the workspace it reads.
 */
export const AgentPanel = memo(function AgentPanel({ actions }: { readonly actions?: ReactNode }) {
  const t = useCopy();
  const ts = useStyledCopy();
  const workspace = useWorkspace();
  const { agent, editor, backend } = workspace;
  const state = useAgentState(agent);
  const references = usePreviewRefs(workspace.project.id);
  const { api } = useServices();
  const [initOpen, setInitOpen] = useState(false);
  const [frame, setFrame] = useState<HTMLElement | null>(null);
  const measuredNarrow = useNarrow(frame);
  const { layout } = useShellLayout();
  const narrow = measuredNarrow || layout === 'compact';
  // Edit and Resend send your words again from where they were (./message-actions/editing-state.ts).
  const editing = useMessageEditing(agent, state.session?.id ?? null, state.messages, state.running);
  const { controls } = editing;
  const testsFirst = useTestsFirstSwitch(api, state.session?.id ?? null, state.running);
  // Terminal mode: the chat in its harness's own terminal; what it did is read back into the chat (a reload).
  const openSessionId = state.session?.id ?? null;
  const reloadChat = useCallback(() => {
    if (openSessionId !== null) void agent.open(openSessionId);
  }, [agent, openSessionId]);
  const terminalMode = useTerminalMode(api, state.session, reloadChat);

  // "Work in its own lane" (./lanes/open-lane.ts): a lane only when the person asks for one.
  const laneRow = useOwnLaneRow(state.session?.toolHost === 'server' ? state.session.id : null, state.running);

  const provider = useAgentPartsValue();
  // A project's editor: an edit opens its review, a test failure its location (the one chat's context).
  const { onOpenDiff, onOpenLocation } = provider;
  const openers = useMemo(
    () => ({
      ...(onOpenDiff === undefined ? {} : { onOpenDiff }),
      ...(onOpenLocation === undefined ? {} : { onOpenLocation }),
    }),
    [onOpenDiff, onOpenLocation],
  );
  // `/plan done`: the same Close plan as the panel's, on the session's open plan.
  const planReview = usePlanReview();
  const closePlan = useClosePlan(planReview);
  // A plan step's Go to plan: this session's Plan section (./agent-sections.ts).
  const planSessionId = state.session?.id ?? null;
  const openPlan = useCallback(() => {
    if (planSessionId !== null) openAgentSection(planSessionId, 'plan');
  }, [planSessionId]);

  const chat = (
    <div className={styles['chat']}>
      {state.status === 'loading' ? (
        <div className={styles['pad']} aria-busy="true">
          <Skeleton lines={4} />
        </div>
      ) : state.status === 'error' && state.error ? (
        <div className={styles['pad']}>
          <ErrorState
            compact
            title={t('code.agent.errorTitle')}
            error={state.error}
            onRetry={() => void agent.start()}
          />
        </div>
      ) : (
        // The one chat's conversation (./chat/OneChatTranscript.tsx), with this project's editor openers and crew cards.
        <OneChatTranscript
          agent={agent}
          controls={controls}
          level={3}
          openers={openers}
          {...(provider.renderers === undefined ? {} : { crewRenderers: provider.renderers })}
          {...(state.session === null ? {} : { onOpenPlan: openPlan })}
          empty={{ title: t('code.agent.empty.title'), description: t('code.agent.empty.description') }}
        />
      )}
      {/* The one chat's composer and notes (./chat/OneChatComposer.tsx), with this project's own pieces. */}
      <OneChatComposer
        agent={agent}
        backend={backend}
        editing={editing}
        draftScope={workspace.project.id}
        label={ts('code.agent.composer')}
        placeholder={ts('code.agent.placeholder')}
        project={{
          openFiles: () => editor.entries.filter((entry) => entry.kind === 'file').map((entry) => entry.path),
          references,
          onRemoveReference: (id) => {
            previewRefs.remove(workspace.project.id, id);
          },
          onReferencesSent: () => {
            previewRefs.clear(workspace.project.id);
          },
          rows: [...(testsFirst === null ? [] : [testsFirst]), ...laneRow],
          closePlan: () => {
            const open = planReview.plan !== null && !planEnded(planReview.plan) ? planReview.plan : null;
            closePlan(open);
          },
          openInit: () => {
            setInitOpen(true);
          },
          notes: (
            <>
              <TerminalModeNotice mode={terminalMode} />
              {/* The session's own lane: its branch, where its merge back stands, and Merge back (./lanes/LaneCard.tsx). */}
              {state.session !== null && state.session.toolHost === 'server' ? (
                <LaneCard sessionId={state.session.id} />
              ) : null}
              <PlanApprovalBar
                {...(state.session === null
                  ? {}
                  : {
                      onGoToPlan: () => {
                        if (state.session !== null) openAgentSection(state.session.id, 'plan');
                      },
                    })}
              />
            </>
          ),
          // The terminal is the session's one writer while it runs (the server refuses a message meanwhile).
          disabled: terminalMode.live,
        }}
      />
    </div>
  );
  const sessionSection =
    state.session !== null && state.session.toolHost === 'server' ? (
      <div className={styles['lead']}>
        <SessionPicker agent={agent} session={state.session} running={state.running} waiting={chatWaiting(state)} />
        <RunsOnControl sessionId={state.session.id} running={state.running} />
        <FocusPicker key={state.session.id} session={state.session} disabled={state.running} />
      </div>
    ) : null;
  return (
    <CodePane
      title={t('code.agent.title')}
      icon="assistant"
      actions={
        <>
          {state.session?.toolHost !== 'server' ? null : (
            // The terminal runs the harness it opened with until it ends: no switch meanwhile.
            <HarnessMenu sessionId={state.session.id} running={state.running || terminalMode.live} />
          )}
          {state.session?.toolHost !== 'server' ? null : (
            // Its Claude account, beside the harness while it runs on Claude Code (../../../app/code/harness/ClaudeAccountMenu.tsx).
            <ClaudeAccountMenu sessionId={state.session.id} running={state.running} compact />
          )}
          {state.session?.toolHost !== 'server' ? null : (
            // Its API key per platform, on this app's agent or OpenCode (../../../app/code/harness/AccountPicksMenu.tsx).
            <AccountPicksMenu sessionId={state.session.id} compact />
          )}
          <TerminalModeSwitch mode={terminalMode} running={state.running} />
          {actions}
          <OpenSessionPin agent={agent} />
          <OpenSessionSettings agent={agent} />
          {state.session === null || state.session.status === 'closed' ? null : (
            <CloseSessionAction disabled={state.running} onClose={() => agent.closeSession()} />
          )}
        </>
      }
    >
      <div className={styles['agent']} ref={setFrame}>
        <AgentSections
          workspace={workspace}
          sessionId={state.session?.id ?? null}
          chat={terminalMode.showing ? <TerminalModePane mode={terminalMode} /> : chat}
          sessionSection={sessionSection}
          waiting={chatWaiting(state)}
          narrow={narrow}
        />
      </div>
      <InitDialog open={initOpen} onOpenChange={setInitOpen} />
    </CodePane>
  );
});
