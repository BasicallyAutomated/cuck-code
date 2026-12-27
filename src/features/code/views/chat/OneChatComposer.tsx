/**
 * The one chat's composer and the notes above it (2026-12-11): the same for a project's chat and a chat with no project. One options menu (the model, the effort,
 * the mode, Auto routing, the chat's memory and knowledge, the Claude Code switch, the context meter), files, voice,
 * the plan's usage notice, one command table (`/stop`, `/compact`, `/model`, `/effort`, `/mode`, `/clear`, `/loop`,
 * `/plan`; `/init` in a project) and one notes box: the mode refused, the starting context, a command's or a loop's
 * notice, a spend pause, questions waiting, messages sent while it works.
 *
 * What a project adds comes in as `project`: the open files a message carries, the preview's references, its own menu
 * rows (tests first, the lane), its plan's Close and `/init`, and its own notes (the terminal, the plan's approval,
 * the lane's card). The two parts (notes, composer) are siblings, so a chat's grid keeps the notes and the composer on
 * rows of their own.
 */
import { useRef, type ReactNode, type RefObject } from 'react';
import type { CodeMessageContext, MeterId } from '../../../../api/contract/index.ts';
import { useEntitlement, useUsageLimitNotice } from '../../../../app/billing/use-billing.tsx';
import { useComposerFiles } from '../../../../app/chat-surface/composer/composer-files.tsx';
import { useChatVoice } from '../../../../app/chat-surface/voice/use-chat-voice.ts';
import { useServices } from '../../../../app/services.ts';
import { SpendParkedBanner } from '../../../../app/spend/SpendParkedBanner.tsx';
import type { CopyText } from '../../../../copy/index.ts';
import { Callout, TourAnchor } from '@cuckcode/ui';
import type { ComposerMenuItem } from '@cuckcode/chat-ui';
import type { PreviewReference } from '../../state/preview-refs.ts';
import type { AgentController } from '../../state/agent.ts';
import { sessionDraftKey } from '../../state/drafts.ts';
import { useAgentState } from '../../state/workspace.ts';
import { ComposerArea } from '../ComposerArea.tsx';
import { StartingContext } from '../Context.tsx';
import type { MessageEditing } from '../message-actions/editing-state.ts';
import { ModeRefusedNotice } from '../Modes.tsx';
import { SESSION_MODES } from '../Modes.data.ts';
import { useLoopCommand } from '../schedules/use-loop.ts';
import { QueuedSteers } from '../steer/SteerMessage.tsx';
import { AgentOptions } from '../tools/AgentOptions.tsx';
import { codeCommands } from '../tools/code-commands.ts';
import type { NoteBackend } from '../tools/composer.ts';
import { useComposerTools } from '../tools/useComposerTools.ts';
import { useSessionActions } from '../tools/use-session-actions.tsx';
import { useSessionRouting } from '../tools/use-session-routing.ts';
import { WaitingBar } from '../waiting/WaitingBar.tsx';
import { sessionSettingsSource, useChatSettingsRows } from '../chats/use-chat-settings.ts';
import { useContextMeter } from '../chats/use-context-meter.ts';
import styles from '../../code.module.css';
import { harnessAccent } from '../../../../app/code/harness/harnesses.ts';

/** Where the drafts of chats with no project are kept (a project's chats keep theirs under its id). */
export const CHATS_DRAFT_SCOPE = 'chats';

/** The meters a chat's replies count against (messages between people are not metered). */
const CHAT_METERS: readonly MeterId[] = ['messages', 'tokens'];

/** What a project's chat adds to the one composer. */
export interface ProjectComposer {
  /** The files open in its editor: a message carries them as context. */
  readonly openFiles: () => readonly string[];
  /** The preview's picked elements, sent with the next message. */
  readonly references: readonly PreviewReference[];
  readonly onRemoveReference: (id: string) => void;
  readonly onReferencesSent: () => void;
  /** Its own rows in the options menu (tests first, the lane). */
  readonly rows: readonly ComposerMenuItem[];
  /** `/plan done`: close its open plan. */
  readonly closePlan: () => void;
  /** `/init`: its project's review (absent: no `/init` here, the phone's: its review is the desk's). */
  readonly openInit?: () => void;
  /** Its own notes (the terminal, the plan's approval, the lane's card). */
  readonly notes: ReactNode;
  /** The composer waits (its terminal runs). */
  readonly disabled: boolean;
}

export interface OneChatComposerProps {
  readonly agent: AgentController;
  readonly backend: NoteBackend & { readonly kind?: 'server' | 'local' };
  /** The chat's editing of a message (its Edit puts the words here). */
  readonly editing: MessageEditing;
  /** Where the drafts are kept (a project's id, or the chats'). */
  readonly draftScope: string;
  readonly label: CopyText;
  readonly placeholder: CopyText;
  /** The field, for the page (the transcript's Ctrl+End comes here); absent: its own. */
  readonly fieldRef?: RefObject<HTMLTextAreaElement | null>;
  /** What a send carries besides the words (the canvas's document in context). */
  readonly sendContext?: () => CodeMessageContext | undefined;
  /** A project's own pieces; absent: a chat with no project. */
  readonly project?: ProjectComposer;
  /** The chat's own notes, whatever its context (a temporary chat's banner). */
  readonly notes?: ReactNode;
  /** A phone: what waits says so in one line, and the next turn's starting context is left to the desk. */
  readonly compact?: boolean;
}

export function OneChatComposer({
  agent,
  backend,
  editing,
  draftScope,
  label,
  placeholder,
  fieldRef,
  sendContext,
  project,
  notes,
  compact = false,
}: OneChatComposerProps) {
  const { api, platform } = useServices();
  const state = useAgentState(agent);
  const sessionId = state.session?.id ?? null;
  const server = state.session?.toolHost === 'server';
  const tools = useComposerTools({ api, backend, agent, state });
  const own = useRef<HTMLTextAreaElement>(null);
  const field = fieldRef ?? own;
  // The plan (`billing`): its usage notice above the field (a spent meter turns Send off), and Add opening the plans.
  const limit = useUsageLimitNotice(CHAT_METERS);
  const attach = useEntitlement('attachments');
  const { zoneRef, ...files } = useComposerFiles({
    conversationId: state.session?.id,
    touch: platform.formFactor === 'mobile' || !platform.finePointer,
    editing: editing.editing !== null,
    onAttachLocked: attach.allowed ? undefined : attach.upgrade,
    focus: () => field.current?.focus(),
  });
  const routing = useSessionRouting(api, state.session, state.running);
  // The chat's memory and knowledge rows, and how much of the model's window it fills (the menu's header).
  const chatSettings = useChatSettingsRows(api, sessionSettingsSource(agent, state.session));
  const context = useContextMeter(sessionId, state.messages);
  const sessionActions = useSessionActions(
    api,
    state.session,
    state.running,
    (content) => {
      void agent.send(content);
    },
    () => {
      if (state.session !== null) void agent.open(state.session.id);
    },
  );
  // The model menu follows the Harness menu at once (its runs-on answer), not the session record loaded with the page.
  const liveEngine = sessionActions.engine ?? state.session?.engine;
  // The field's outline says which harness answers, before a word is sent (2026-12-20).
  const accent = harnessAccent(liveEngine);
  // `/loop` (A5.5): the app runs it, the chat reloads after each run.
  const loop = useLoopCommand(api, sessionId, () => void agent.start());
  const draftKey = sessionDraftKey(state.session?.id, draftScope);
  const send = (content: string): void => {
    if (tools.note(content)) return;
    const openFiles = project?.openFiles() ?? [];
    const canvas = sendContext?.();
    const contextOf: CodeMessageContext | undefined =
      openFiles.length === 0 ? canvas : { ...canvas, openFiles: [...openFiles] };
    void agent.send(content, contextOf, files.on && files.attachments.length > 0 ? files.attachments : undefined);
  };
  // Voice turns (media.sessionVoice): the words heard go out as this send; the reply can be read aloud.
  const voice = useChatVoice({ chatKey: draftKey, send, running: state.running, messages: state.messages });
  // The one command table (../tools/code-commands.ts): a project adds `/init` and its plan's Close.
  const commands = codeCommands({
    agent,
    running: state.running,
    messages: state.messages,
    backendKind: backend.kind ?? 'server',
    compact: sessionActions.compact,
    tool: (id, text) => tools.command(id, text),
    loop: (text) => loop.run(text),
    closePlan: project?.closePlan ?? (() => undefined),
    ...(project?.openInit === undefined ? {} : { openInit: project.openInit }),
  });
  const options = (
    <AgentOptions
      api={api}
      choice={state.choice}
      onChoice={(patch) => {
        agent.setChoice(patch);
      }}
      mode={state.session?.permissionMode ?? 'ask'}
      modes={SESSION_MODES}
      onModeChange={(next) => {
        void agent.setMode(next);
      }}
      running={state.running}
      disabled={state.status !== 'ready'}
      extra={[...(project?.rows ?? []), ...chatSettings, ...sessionActions.rows]}
      routingOn={routing.on}
      routing={routing.rows}
      context={context}
      {...(liveEngine === undefined ? {} : { engine: liveEngine })}
    />
  );
  const composer = (
    <ComposerArea
      label={label}
      placeholder={placeholder}
      draftKey={draftKey}
      voice={voice}
      prefill={state.prefill}
      onClearPrefill={() => {
        agent.clearPrefill();
      }}
      editing={editing.editing}
      onCancelEdit={editing.cancel}
      onSaveEdit={editing.save}
      onSend={send}
      onStop={() => {
        agent.stop();
      }}
      files={files}
      fieldRef={field}
      {...(accent === undefined ? {} : { accent })}
      commands={commands}
      running={state.running}
      disabled={state.status !== 'ready' || state.session?.status === 'closed' || project?.disabled === true}
      canSend={!limit.blocked}
      {...(project === undefined
        ? {}
        : {
            references: project.references,
            onRemoveReference: project.onRemoveReference,
            onReferencesSent: project.onReferencesSent,
          })}
      options={project === undefined ? <TourAnchor id="chat.model">{options}</TourAnchor> : options}
    />
  );
  return (
    <>
      {/* What waits between the conversation and the composer, in ONE box that scrolls on its own past its cap. */}
      <div className={styles['chat-notes']}>
        {notes}
        <ModeRefusedNotice refused={state.modeRefused} />
        {/* What the next turn starts with: the desk's disclosure (a phone keeps the room for the conversation). */}
        {server && sessionId !== null && !compact ? (
          <div className={styles['pad']}>
            <StartingContext sessionId={sessionId} turns={state.messages.length} />
          </div>
        ) : null}
        {tools.notice === null ? null : (
          <div role="status">
            <Callout tone={tools.notice.tone === 'warning' ? 'warning' : 'neutral'}>{tools.notice.text}</Callout>
          </div>
        )}
        {loop.notice === null ? null : (
          <div role="status">
            <Callout tone={loop.notice.tone === 'warning' ? 'warning' : 'neutral'}>{loop.notice.text}</Callout>
          </div>
        )}
        {limit.notice}
        {server && sessionId !== null ? <SpendParkedBanner sessionId={sessionId} /> : null}
        {project?.notes}
        <WaitingBar agent={agent} compact={compact} />
        {/* Sent while it works (steering): each waits here until it lands in the reply. */}
        <QueuedSteers steers={state.steers} />
        {sessionActions.ultrareview}
      </div>
      {editing.dialogs}
      <div ref={zoneRef}>
        {/* The chat tour's anchors (the Chat tab's tour finds its composer and options in an open chat). */}
        {project === undefined ? <TourAnchor id="chat.composer">{composer}</TourAnchor> : composer}
      </div>
    </>
  );
}
