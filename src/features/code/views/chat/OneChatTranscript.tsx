/**
 * The one chat's conversation (2026-12-11): the same transcript wherever a chat sits — a project's chat in the Code tab, a chat with no project,
 * the Chat tab's. One set of rows (the chat surface's ChatMessage), one reply (its reasoning, words, calls, the shared
 * cards and its sources: ./one-chat-canvas.tsx › useCanvasReply), every card a chat draws (./agent-parts.ts ›
 * chatPartRenderers), thumbs, each message's More rows (Copy link, Report, plugins), a deep link's row, the history's
 * edge, compaction and "cleared" dividers, Stopped and Failed with Retry, and Ctrl+Home/End out of the conversation.
 *
 * What differs by context comes in as props, never as another transcript: the openers of a project's editor (an edit's
 * review, a test failure's location), the crew's cards (the project's crew tab, or the chat's crew sheet), the host's
 * canvas cards (the Chat tab's documents and apps), and the rows' heading level.
 */
import { useCallback, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { FeedbackRating, Message } from '../../../../api/contract/index.ts';
import { CAPABILITIES } from '../../../../../config/capabilities.ts';
import { MarkdownUiStateContext } from '../../../../app/markdown/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { ChatTranscript as TranscriptEngine } from '@cuckcode/chat-ui';
import { AgentPartView, AgentPartsProvider, Callout, EmptyState, type AgentPartsContextValue } from '@cuckcode/ui';
import { ChatMessage, TurnErrorNote } from '../../../../app/chat-surface/ChatMessage.tsx';
import { errorHasRow } from '../../../../app/chat-surface/error-has-row.ts';
import { useChatRowStyle } from '../../../../app/chat-surface/row-style.ts';
import { MessageMoreContext } from '../../../../app/chat-surface/actions/more-context.ts';
import { ALL_MESSAGE_ACTIONS, canForkAt, type MessageControls } from '../../../../app/chat-surface/actions/index.ts';
import type { SessionChatCanvas, SessionChatProps } from '../../../../app/session-chat/types.ts';
import { chatPartRenderers } from '../../state/agent-parts.ts';
import { compactionsOf, messageKey, type AgentController } from '../../state/agent.ts';
import { createRowUiState } from '../../state/row-ui.ts';
import { useAgentState } from '../../state/workspace.ts';
import { agentNoticeText } from '../agent-notice.ts';
import { HistoryEdge } from '../HistoryEdge.tsx';
import { focusEdgeControl } from '../history-edge-focus.ts';
import { withClearedDivider } from '../sessions/cleared-rows.tsx';
import { TurnStatus } from '../status/TurnStatus.tsx';
import { CompactionDivider } from '../tools/CompactionDivider.tsx';
import { useCanvasReply } from '../chats/one-chat-canvas.tsx';
import { TranscriptFilter } from '../../../../app/chat-surface/TranscriptFilter.tsx';
import { rowShown } from '../../../../app/message-parts/reply-filter.ts';
import { replyFlow } from '../../../../app/message-parts/reply-flow.ts';
import { ReplyFilterContext, useTranscriptFilter } from '../../../../app/message-parts/transcript-filter.ts';
import { useLinkedMessage } from '../chats/linked-message.ts';
import { useMessageMore } from '../chats/use-message-more.tsx';
import { STEP_CARD_RENDERERS, StepCardHostContext, useStepCardHost } from './step-cards.ts';
import { TOUCH_APPROVAL_RENDERERS } from './touch-approvals.ts';

export interface OneChatTranscriptProps {
  readonly agent: AgentController;
  readonly controls: MessageControls;
  /** The rows' heading level: 2 on a chat's own page, 3 inside a project's pane. */
  readonly level: 2 | 3;
  /** A project's editor: an edit opens its review, a test failure its location. Absent: no editor here. */
  readonly openers?: Pick<AgentPartsContextValue, 'onOpenDiff' | 'onOpenLocation'>;
  /** The crew's cards (the project's crew tab, or the chat's crew sheet). */
  readonly crewRenderers?: AgentPartsContextValue['renderers'];
  /** The message the host's URL names (../chats/linked-message.ts). */
  readonly link?: SessionChatProps['link'];
  /** The host's canvas cards for a reply's documents and apps; absent: none. */
  readonly Part?: SessionChatCanvas['Part'];
  /** Ctrl+End goes to it. */
  readonly composerField?: RefObject<HTMLTextAreaElement | null>;
  /** Ctrl+Home with no earlier history to load; absent: it stays in the conversation. */
  readonly focusHeading?: () => void;
  /** The empty chat's words. */
  readonly empty: { readonly title: CopyText; readonly description: CopyText };
  /** Drawn after the transcript (the chat's crew sheet). */
  readonly after?: ReactNode;
  /** A plan step's Go to plan (the desk's Plan section, the phone's More); absent: none (no plan view here). */
  readonly onOpenPlan?: () => void;
}

export function OneChatTranscript({
  agent,
  controls,
  level,
  openers,
  crewRenderers,
  link,
  Part,
  composerField,
  focusHeading,
  empty,
  after,
  onOpenPlan,
}: OneChatTranscriptProps) {
  const t = useCopy();
  const state = useAgentState(agent);
  const sessionId = state.session?.id ?? null;
  // A reply's reasoning, words, calls and cards in the order they came, with the host's canvas cards when it has one.
  const Reply = useCanvasReply(Part);
  // A deep link's message: marked, brought into view and focused once it is loaded.
  const linked = useLinkedMessage(state.messages, link);
  // Each message's More rows (Copy link, Report, the plugins').
  const more = useMessageMore(sessionId ?? '');
  const mode = state.session?.permissionMode ?? 'ask';
  const parts = useMemo<AgentPartsContextValue>(
    () => ({
      onAction: (action) => {
        void agent.act(action);
      },
      mode,
      live: {
        subscribe: (listener: () => void) => agent.subscribe(listener),
        isBusy: (partId: string) => agent.state().busyIds.has(partId),
        output: (streamId: string) => agent.state().outputs[streamId],
      },
      ...openers,
      // The steps that wait on the person (./step-cards.ts), then the crew's cards.
      renderers: { ...chatPartRenderers(), ...TOUCH_APPROVAL_RENDERERS, ...STEP_CARD_RENDERERS, ...crewRenderers },
    }),
    [agent, mode, openers, crewRenderers],
  );
  const stepHost = useStepCardHost(agent, onOpenPlan);
  const [rowUi] = useState(createRowUiState);
  const last = state.messages.at(-1);
  const retry = useCallback(() => void agent.retry(), [agent]);
  // A reply's thumbs (`chat.feedback`), on every chat.
  const rate = useCallback(
    (message: Message, value: FeedbackRating | null, reason: string | null) =>
      void agent.rate(message.id, value, reason),
    [agent],
  );
  const rows = useChatRowStyle(level);
  // What the chat shows (this device's choice for every chat), and the person's last message to jump back to.
  const filter = useTranscriptFilter();
  const lastMine = state.messages.findLast((message) => message.role === 'user' && message.author?.kind !== 'system');
  const jumpBack =
    lastMine === undefined || filter.hidden.has('mine')
      ? null
      : { key: messageKey(lastMine), label: t('chatSurface.view.jumpToMine') };
  // Ctrl+Home and Ctrl+End leave the conversation: up to the history's edge (else the heading), down to the composer.
  const edge = useRef<HTMLDivElement>(null);
  const exitStart = useCallback(() => {
    if (!focusEdgeControl(edge.current)) focusHeading?.();
  }, [focusHeading]);
  const exitEnd = () => {
    composerField?.current?.focus();
  };
  return (
    <AgentPartsProvider value={parts}>
      <StepCardHostContext value={stepHost}>
        <MarkdownUiStateContext value={rowUi}>
          <ReplyFilterContext value={filter.hidden}>
            <MessageMoreContext value={more.more}>
              <TranscriptEngine
                label={t('code.agent.transcript')}
                following={state.running}
                isEmpty={state.messages.length === 0}
                empty={<EmptyState icon="assistant" title={empty.title} description={empty.description} />}
                header={<HistoryEdge agent={agent} state={state} ref={edge} />}
                onStartReached={() => void agent.loadOlder()}
                onExitStart={exitStart}
                onExitEnd={exitEnd}
                reveal={linked}
                jumpBack={jumpBack}
                controls={
                  state.messages.length === 0 ? undefined : (
                    <TranscriptFilter
                      hidden={filter.hidden}
                      onShow={filter.setShown}
                      onShowEverything={filter.showEverything}
                    />
                  )
                }
              >
                {/* After a /clear, the earlier messages fold behind "cleared, view earlier" (../sessions/cleared-rows.tsx). */}
                {withClearedDivider(state.session, state.messages, (message, at) =>
                  // A row the filter hides wholly is not drawn (a deep link's row always is).
                  !rowShown(message, () => replyFlow(message), filter.hidden) && messageKey(message) !== linked
                    ? []
                    : [
                        <ChatMessage
                          key={messageKey(message)}
                          message={message}
                          latest={message === last}
                          controls={controls}
                          caps={ALL_MESSAGE_ACTIONS}
                          running={state.running}
                          sessionId={sessionId}
                          canFork={canForkAt(state.messages, at)}
                          // Running before the chat opened: its mark shows the eye at once (nothing starts now).
                          wasRunning={messageKey(message) === state.reattached}
                          continued={state.messages[at - 1]?.role === 'assistant'}
                          rows={rows}
                          Reply={Reply}
                          {...(message.status === 'streaming' ? { status: <TurnStatus agent={agent} /> } : {})}
                          {...(message === last ? { turnError: state.turnError } : {})}
                          onRetry={retry}
                          {...(CAPABILITIES.chat.feedback ? { onRate: rate } : {})}
                          marked={messageKey(message) === linked}
                        />,
                        ...compactionsOf(message).map((part, index) => (
                          <CompactionDivider key={`compact-${messageKey(message)}-${String(index)}`} part={part} />
                        )),
                      ],
                )}
                {state.hostPrompts.map((part) => (
                  <AgentPartView key={part.id} part={part} />
                ))}
                {state.notice === null ? null : (
                  <div role="status">
                    <Callout tone="neutral" icon="info">
                      {agentNoticeText(state.notice)}
                    </Callout>
                  </div>
                )}
                {/* A failed reply says so on its row, with Retry; this is for an error no row shows. */}
                {state.turnError === null || errorHasRow(state.messages) ? null : (
                  <TurnErrorNote error={state.turnError} running={state.running} onRetry={retry} />
                )}
              </TranscriptEngine>
            </MessageMoreContext>
          </ReplyFilterContext>
          {more.dialog}
          {after}
        </MarkdownUiStateContext>
      </StepCardHostContext>
    </AgentPartsProvider>
  );
}
