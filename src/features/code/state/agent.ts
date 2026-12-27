/**
 * The Code tab's agent conversation, framework-free (React reads it with useSyncExternalStore): one coding session
 * per project and host (the newest one whose tools run where this workspace runs them, or a new one), its messages,
 * the turn in flight, and every card action.
 *  - Turns stream through the workspace backend (`startTurn`): the server's sandbox, or the local host
 *    (`runLocalTurn`). The reply's text streams into the markdown pipeline (a render document per stretch of its
 *    words, src/app/message-parts); its parts arrive as `message.part` events and update in place, in the order they happen.
 *  - Card actions are `AgentPartAction`s: the local host's own prompts are answered on the host, a local checkpoint
 *    restores on the host, `stop` cancels the turn, and the rest go to `ApiClient.actOnCodePart`.
 *  - Live command output (server-hosted sessions) is collected per `streamId` for the CommandCards.
 * One session per project is the 5G seam for multi-agent work: a SessionCoordinator would hold several of these.
 */
import type { ApiClient } from '../../../api/index.ts';
import type {
  FeedbackRating,
  CodeRewindRestore,
  AgentPart,
  AgentPartAction,
  ApiErrorBody,
  ApiErrorCode,
  Attachment,
  CheckpointPart,
  CodeCommandMode,
  SupervisorProtectionValues,
  CodeEffort,
  CodeMessageContext,
  CodeSession,
  FileEditPart,
  Message,
  MessagePart,
  PermissionMode,
  PermissionRequestPart,
  SendCodeMessageRequest,
  SteerPart,
  StreamLifecycleEvent,
  StreamOutcome,
} from '../../../api/contract/index.ts';
import { answersMessage, answerWords, CLAUDE_CODE_MODELS, CODE_EFFORTS } from '../../../api/contract/index.ts';
import { startSessionRequest, type CodeWorkspaceSwitches } from '../../../app/code/switches.ts';
import { answeredPart } from '../../../app/code/local/permissions.ts';
import { reconnectDelayMs } from '../../../app/server-access/reconnect-delay.ts';
import type { CodeWorkspaceBackend, WorkspaceAgentTurn } from '@cuckcode/ui/code';
import { textDocKey, type MarkdownClient } from '../../../app/markdown/index.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { storageGet, storageSet } from '../../../lib/storage.ts';
import { uuidv7 } from '../../../lib/uuid.ts';
import { DEFAULT_CHOICE, rememberChoice, rememberedChoice } from './choice-store.ts';
import type { LiveActivity } from './turn-status.ts';
import { openGroupOf, withQuestionGroups, type QuestionDrafts } from './question-groups.ts';
import { placesWords, replyRenderItems } from '../../../app/message-parts/reply-flow.ts';
import { indexedAgentParts, partsOfType } from './part-index.ts';

export type { LiveActivity } from './turn-status.ts';

/** While a turn runs, the most often the views hear about its changes (they all commit together then). */
export const NOTIFY_RUNNING_MS = 120;

/**
 * How many messages a page of the history holds at most (the newest on open, then older ones as the person scrolls
 * up). The server bounds a page by size too, so a long session's page holds fewer (2026-11-29: the newest 100 turns of
 * a 1,715-turn session were 2.1 MB and ground the app).
 */
export const HISTORY_LIMIT = 40;
/**
 * How a chat opens (2026-12-25: text, "load in live"): the newest question and
 * its answer first, shown the moment they are here, then the messages before them by themselves, a few and then the
 * rest of the first `HISTORY_LIMIT`. Older ones come when the person asks (`loadOlder`).
 */
export const FIRST_PAGE = 2;
export const FILL_PAGES: readonly number[] = [8, HISTORY_LIMIT - FIRST_PAGE - 8];

export interface AgentState {
  readonly status: 'loading' | 'ready' | 'error';
  readonly error: ApiErrorBody | null;
  readonly session: CodeSession | null;
  readonly messages: readonly Message[];
  /** The local host's prompts this session (local mode), pending or answered. */
  readonly hostPrompts: readonly PermissionRequestPart[];
  readonly running: boolean;
  /** Parts whose action is being sent. */
  readonly busyIds: ReadonlySet<string>;
  /** Live output per command `streamId`. */
  readonly outputs: Readonly<Record<string, string>>;
  /** The last turn failed (not a stop). */
  readonly turnError: ApiErrorBody | null;
  /**
   * A short notice: a card answered after its turn had ended, or what a `/model` or `/effort` command set; null
   * otherwise. Cleared by the next send.
   */
  readonly notice: AgentNotice | null;
  /** Answers saved on the cards of questions asked together, until the group's last answer sends them all. */
  readonly questionDrafts: QuestionDrafts;
  /** The mode the person last picked that the server refused as above their ceiling (A2.4); null otherwise. */
  readonly modeRefused: PermissionMode | null;
  /**
   * The model and effort picked for this session (`/model`, `/effort`, A2.17); null: the router's choice. Kept per
   * session (./choice-store.ts): leaving and coming back, a reload or another view of it shows the same choice.
   */
  readonly choice: ModelChoice;
  /** Text to put in the composer once (a takeover's draft, `open`); the panel takes it with `clearPrefill`. */
  readonly prefill: string | null;
  /**
   * What the running turn is doing between its parts (`message.activity`: waiting for the model, writing a tool
   * call, the reviewer deciding), with when this page heard it; null when nothing beyond the parts is said.
   */
  readonly activity: LiveActivity | null;
  /** Where the older history continues (`prevCursor` of the oldest page loaded); null: the start is loaded. */
  readonly older: string | null;
  /** An older page is being read (`loadOlder`). */
  readonly loadingOlder: boolean;
  /** Reading the older page failed (`loadOlder` again retries); null otherwise. */
  readonly olderError: ApiErrorBody | null;
  /**
   * The messages this page sent while the turn runs (steering, `steerCodeMessage`), still waiting to land in the
   * reply, oldest first: shown above the composer until the reply's `steer` part says where each went.
   */
  readonly steers: readonly QueuedSteer[];
  /**
   * The reply that was already running when the session opened here (its row key), followed again as it stood: its row
   * shows it working at once, with no "it starts now" opening (its mark's eye is open from the first frame); null: none.
   */
  readonly reattached: string | null;
  /**
   * The running reply lost its stream (the engine did not answer: `engine_unreachable`, the connection dropped, the
   * stream closed with no end): it runs on on the server, and this page polls until the engine answers, then follows it
   * again as it stands (`snapshot`). Its status line says "Reconnecting…"; never the turn error (2026-11-30).
   */
  readonly reconnecting: boolean;
}

/** The messages the server still holds for the session's running reply, as this page shows them: queued. */
export function queuedSteersOf(session: CodeSession): readonly QueuedSteer[] {
  return (session.pendingSteers ?? []).map((pending) => ({ ...pending, status: 'queued' }));
}

/** A message sent while the turn runs, before the reply says it landed (`sending`: the server has not answered yet). */
export interface QueuedSteer {
  readonly id: string;
  readonly text: string;
  /** The reply it starts if it misses the running one (the server's `carried`). */
  readonly replyId: string;
  readonly sentAt: string;
  readonly status: 'sending' | 'queued';
}

/**
 * What answers the next message: a model id, `AUTO_MODEL_ID` (`/model auto`: the routing ladder picks each message's
 * model), or null: no pick (the ladder picks while the session's routing is on, else the app's default model answers);
 * an effort, or null. The one options menu's (../../../app/code/options/AgentOptions.tsx).
 */
export type { ModelChoice } from '../../../app/code/options/AgentOptions.tsx';
import type { ModelChoice } from '../../../app/code/options/AgentOptions.tsx';

export interface AgentController {
  state(): AgentState;
  subscribe(listener: () => void): () => void;
  /** Finds or starts the session and loads its history (its newest page). */
  start(): Promise<void>;
  /** Reads the page of history before the oldest one loaded (nothing when the start is loaded or one is on its way). */
  loadOlder(): Promise<void>;
  /** Gives up the chat being opened (its answer is dropped), so the one asked for next never waits for it. */
  abandonLoad(): void;
  /**
   * Switches to the session `sessionId` (one another view started, e.g. "Continue from Claude Code") and loads its
   * history; `prefill` goes in the composer, nothing is sent.
   */
  open(sessionId: string, prefill?: string): Promise<void>;
  /**
   * Switches to the session `sessionId` even while a reply runs in the open one (the chat strip): that reply runs on
   * on the server, as when the view is left, and opening its session again re-attaches to it. Nothing when it is open.
   */
  switchTo(sessionId: string): Promise<void>;
  /**
   * Starts a fresh session in the same project (its own history, mode, model and runs-on) and switches to it. A turn
   * running here runs on, on the server, as with `switchTo`.
   */
  newSession(): Promise<void>;
  /** Renames the open session. */
  renameSession(title: string): Promise<void>;
  /**
   * Pins (true) or unpins the open session (`CodeSession.pinnedAt`): pinned sessions list first and show in the Code
   * tab's Pinned section, on every device. A refusal shows as the turn error.
   */
  setPinned(pinned: boolean): Promise<void>;
  /**
   * What the open session may use (`CodeSession.commands` / `machinesOff`): how its commands run and the machines
   * turned off for it. Applies from its next message. A refusal is thrown (the settings dialog says it).
   */
  setLimits(patch: {
    readonly commands?: CodeCommandMode | null;
    readonly machinesOff?: readonly string[];
    /** The chat's own supervisor switches, the whole layer (`CodeSession.protections`). */
    readonly protections?: Partial<SupervisorProtectionValues>;
    /** Auto Resume (`CodeSession.autoResume`). Absent: no change. */
    readonly autoResume?: boolean;
    /** Account Cycling (`CodeSession.accountCycling`), independent of `autoResume`. Absent: no change. */
    readonly accountCycling?: boolean;
  }): Promise<void>;
  /**
   * A chat's own settings on its session (one chat, step 14b; the Chat tab's, on a chat on sessions): its knowledge
   * bases and its memory switch. Applies from its next message. A refusal is thrown (the caller says it).
   */
  setChatSettings(patch: {
    readonly knowledgeBaseIds?: readonly string[];
    readonly useMemory?: boolean;
  }): Promise<void>;
  clearPrefill(): void;
  /**
   * Sends a message. While a turn runs it is a steer (`steerCodeMessage`): it waits above the composer and lands in the
   * reply between the agent's steps; one the reply misses starts the next reply, which this page then follows.
   * `attachments`: files already uploaded that go with the words (`attachmentIds`; never with a steer).
   */
  send(content: string, context?: CodeMessageContext, attachments?: readonly Attachment[]): Promise<void>;
  act(action: AgentPartAction): Promise<void>;
  stop(): void;
  setMode(mode: PermissionMode): Promise<void>;
  /**
   * Back to before the turn of `messageId` (its reply), as `restore` asks (A2.16, 2026-12-02): it and every later
   * message leave the conversation, and/or the turn's checkpoint puts the files back. Absent: the server's default
   * (both when the turn has a checkpoint, else the conversation only). A running reply is stopped first. On the server
   * through `rewindCodeSession`; a local session restores on its own host.
   */
  rewind(messageId: string, restore?: CodeRewindRestore): Promise<void>;
  /** Puts `text` in the composer to be edited and sent again (Edit and resend: a code session has no branches). */
  prefill(text: string): void;
  /** Sends `content` again as a new message; while a turn runs it is stopped first (the caller has asked). */
  resend(content: string): Promise<void>;
  /**
   * A message's Edit and Resend (2026-12-09): back to just before the person's words `messageId` (their turn and
   * every later one leave the conversation; the files as `restore` says, the conversation only by default), then
   * `content` (the same words, or edited) is sent with the files they carried (true once sent; its reply is not waited
   * for). The words sent are a new version of the ones they replace (`Message.versions`, decision D1): once their reply
   * ends, the transcript's versions are read again so the navigator shows. A running turn is stopped first (the caller
   * has asked). False, and
   * nothing sent, when it could not go back (a refusal shows as the turn error) or `messageId` is not the person's.
   */
  resendFrom(messageId: string, content: string, restore?: CodeRewindRestore): Promise<boolean>;
  /**
   * Asks for the reply of `messageId` again: the turn is rewound (its files put back, it and everything after it leave
   * the conversation) and the person's words before it are sent again. Where nothing can be rewound it is asked as a
   * new message.
   */
  regenerate(messageId: string): Promise<void>;
  /**
   * Shows the version `versionId` of the person's words (one of `Message.versions.ids`, decision D1) with the
   * conversation that followed it (`switchCodeMessageVersion`), then reads the transcript again in place. Nothing while
   * a reply runs; a refusal shows as the turn error.
   */
  switchVersion(versionId: string): Promise<void>;
  /**
   * The person's thumbs on a finished reply (`setCodeMessageFeedback`, one chat step 14c; a thumbs-down may say why),
   * shown at once and put back when the server refuses; `null` clears it.
   */
  rate(messageId: string, value: FeedbackRating | null, reason: string | null): Promise<void>;
  /** Retries after a failed turn: the last of the person's messages is sent again. */
  retry(): Promise<void>;
  /**
   * Forks from `messageId` (a reply: through its turn; the person's words: up to the turn before them) into a new session
   * with the same project and the source's mode (held to the person's ceiling), and opens it. False when nothing
   * could be forked (the turn error says why).
   */
  fork(messageId: string): Promise<boolean>;
  /**
   * Closes the session (A1.23): the server takes no more replies for it and removes its scratch folder. A refusal
   * (it is answering) shows as the turn error; the session stays as it was.
   */
  closeSession(): Promise<void>;
  /**
   * `/clear` (design notes 2026-12-02 § C): the same session starts a fresh conversation; its earlier messages
   * reload, kept behind the "cleared" divider (`CodeSession.clearedAt`). Nothing while a reply runs; a refusal shows
   * as the turn error.
   */
  clear(): Promise<void>;
  /** Sets the model or the effort every later message of this session asks for (A2.17). */
  setChoice(patch: Partial<ModelChoice>): void;
  dispose(): void;
}

export interface AgentControllerOptions {
  // A message's versions (absent in a host that keeps none: its words show no navigator).
  readonly api: Partial<Pick<ApiClient, 'switchCodeMessageVersion'>> &
    Pick<
      ApiClient,
      | 'listCodeSessions'
      | 'startCodeSession'
      | 'getCodeSession'
      | 'listCodeSessionMessages'
      | 'updateCodeSession'
      | 'actOnCodePart'
      | 'rewindCodeSession'
      | 'forkCodeSession'
      | 'sendCodeMessage'
      | 'steerCodeMessage'
    > &
    // `/clear` (absent in a host that offers no clear); a reply's thumbs (absent where replies are not rated).
    Partial<Pick<ApiClient, 'clearCodeSession' | 'setCodeMessageFeedback'>>;
  readonly backend: CodeWorkspaceBackend;
  readonly markdown: Pick<MarkdownClient, 'openStream' | 'closeStream' | 'renderMessages'>;
  readonly switches: CodeWorkspaceSwitches;
  /** The project's default mode, for a new session. */
  readonly permissionMode: PermissionMode;
  /** Files the agent changed or a restore put back: the tab refreshes what shows them. */
  readonly onFilesChanged?: (paths: readonly string[]) => void;
  /**
   * Starts a new session instead of `startCodeSession` (a projectless chat's: `startProjectlessChat`, since its
   * container is no project a session can be started in).
   */
  readonly startSession?: () => Promise<CodeSession>;
  /**
   * What a page of history needs besides its words (each reply's info line, ../../../app/message-calls). An earlier
   * page waits for it with the words' render, for at most `PREPARE_MS`, so it is drawn whole above the reader; the
   * page a chat opens with never waits: its words show, and the line fills in under them.
   */
  readonly prepare?: (messages: readonly Message[], sessionId: string) => Promise<void>;
}

/** The most an earlier page of history waits for `prepare` (a slow read then fills in after). */
export const PREPARE_MS = 600;

/**
 * What a lost stream fails with: the engine did not answer (the relay's, the LAN gateway's or the hub's
 * `engine-unavailable`), the network, a timeout, a 503 in front of the engine, or the stream closing with no end. The
 * reply runs on on the server, so a running reply reconnects instead of showing the turn error (2026-11-30, the
 * owner on an iPhone in AutoHUB until a refresh).
 * A server's own `message.error` is never one of these, whatever its code: it ended the reply.
 */
const TRANSPORT_FAILURES: ReadonlySet<ApiErrorCode> = new Set<ApiErrorCode>([
  'engine_unreachable',
  'network',
  'timeout',
  'unavailable',
  'stream_interrupted',
]);

/**
 * How many times in a row a reply is followed again while its stream fails before a single event comes: then the
 * failure is shown (a door that answers the session but never the stream would otherwise be asked forever).
 */
export const MAX_SILENT_RESUMES = 5;

/** A page shown again after being hidden at least this long follows its running reply again (`pageReturned`). */
export const RESUME_HIDDEN_MS = 5000;

/** A reply this page follows: how it was opened, so it can be opened again (`reconnect`, `pageReturned`). */
interface Run {
  readonly sessionId: string;
  readonly assistantKey: string;
  readonly userKey: string;
  /** What it was sent with; sent again with `snapshot` (the same reply id re-attaches: never a second turn). */
  readonly request: SendCodeMessageRequest;
  readonly open: (
    request: SendCodeMessageRequest,
    onEvent: (event: StreamLifecycleEvent) => void,
  ) => WorkspaceAgentTurn;
  /** The server runs it whoever follows it: a lost stream reconnects (a local turn's tools run in this page's host). */
  readonly resumable: boolean;
  /** Re-attaches in a row whose stream failed before any event (`MAX_SILENT_RESUMES`); also the poll's first step. */
  readonly resumes: number;
}

const INITIAL: AgentState = {
  status: 'loading',
  error: null,
  session: null,
  messages: [],
  hostPrompts: [],
  running: false,
  busyIds: new Set(),
  outputs: {},
  turnError: null,
  notice: null,
  questionDrafts: {},
  modeRefused: null,
  choice: DEFAULT_CHOICE,
  prefill: null,
  activity: null,
  older: null,
  loadingOlder: false,
  olderError: null,
  steers: [],
  reattached: null,
  reconnecting: false,
};

const rememberedKey = (projectId: string): string => `cuck.code.session.${projectId}`;

/** The session the person last had open in a project (a browser store; absent or blocked: none). */
export function rememberedSession(projectId: string): string | null {
  return storageGet(rememberedKey(projectId));
}

/** Makes `sessionId` the one a project opens with next (the Pinned section's Open, before it opens the project). */
export function rememberSession(projectId: string, sessionId: string): void {
  // A blocked store: the write is dropped and the newest open session opens next time.
  storageSet(rememberedKey(projectId), sessionId);
}

/** The row key of a message: its client id when it has one (also its markdown render document). */
export type CompactionPart = Extract<NonNullable<Message['parts']>[number], { type: 'compaction' }>;

export const messageKey = (message: Message): string => message.clientMessageId ?? message.id;

/** The agent parts of a message, in order (worked out once per parts array: ./part-index.ts; never change it). */
export function agentParts(message: Message): readonly AgentPart[] {
  return indexedAgentParts(message);
}

// A reply's parts as what it draws, in order (its cards, reasoning and words): src/app/message-parts/reply-flow.ts.
export {
  replyFlow,
  replyItems,
  TOOLS_WITH_OWN_CARD,
  type ReplyFlowItem,
  type ReplyItem,
} from '../../../app/message-parts/reply-flow.ts';

/** The compactions that follow a reply, from the session's history (drawn as dividers; the model is never sent them). */
export function compactionsOf(message: Message): readonly CompactionPart[] {
  return partsOfType(message, 'compaction');
}

/** Every checkpoint the session took, newest last. */
export function checkpointsOf(state: Pick<AgentState, 'messages'>): CheckpointPart[] {
  return state.messages.flatMap((message) => partsOfType(message, 'checkpoint'));
}

/**
 * The message whose turn is running now: the last one while a turn runs and it is a reply; none otherwise. A card
 * of any other message belongs to a turn that is over, and nothing can answer it.
 */
export function runningMessage(state: Pick<AgentState, 'running' | 'messages'>): Message | null {
  const last = state.messages.at(-1);
  return state.running && last?.role === 'assistant' ? last : null;
}

/** A permission card still waiting (a lookup per message: ./part-index.ts). */
const hasOpenCard = (message: Message): boolean =>
  partsOfType(message, 'permission_request').some((part) => part.status === 'pending');

/**
 * Permission cards still `pending` on a turn that is no longer running read as `expired` (the server settles them
 * when a turn ends; this covers older history and a card seen after the turn ended). Same object when none changes.
 */
export function expireStaleCards(state: Pick<AgentState, 'running' | 'messages'>): readonly Message[] {
  const live = runningMessage(state);
  const messages = state.messages.map((message) => {
    if (message === live || message.parts === undefined || !hasOpenCard(message)) return message;
    return { ...message, parts: message.parts.map(expiredPart) };
  });
  return messages.some((message, index) => message !== state.messages[index]) ? messages : state.messages;
}

function expiredPart(part: MessagePart): MessagePart {
  return part.type === 'permission_request' && part.status === 'pending'
    ? { ...part, status: 'expired', decision: null }
    : part;
}

/** What waits for the user: pending permission prompts (the reply's and the local host's) and pending edits. */
export function pendingParts(state: AgentState): (PermissionRequestPart | FileEditPart)[] {
  const live = runningMessage(state);
  const fromReplies = (live === null ? [] : [live]).flatMap((message) =>
    agentParts(message).filter(
      (part): part is PermissionRequestPart | FileEditPart =>
        (part.type === 'permission_request' || part.type === 'file_edit') && part.status === 'pending',
    ),
  );
  return [...fromReplies, ...state.hostPrompts.filter((part) => part.status === 'pending')];
}

const isReply = (message: Message): boolean => message.role === 'assistant';

/** Whether the server keeps the session's model and effort (`CodeSession.modelId`; absent: an older server). */
const holdsChoice = (session: CodeSession): boolean => 'modelId' in session || 'effort' in session;

/** The session's model and effort: the server's (the same on every device), else what this device kept. */
function choiceOf(session: CodeSession): ModelChoice {
  if (!holdsChoice(session)) return rememberedChoice(session.id);
  return { modelId: session.modelId ?? null, effort: session.effort ?? null };
}

const partId = (part: MessagePart): string | null => ('id' in part && typeof part.id === 'string' ? part.id : null);

/** A notice the agent panel shows above the composer (./agent.ts `notice`). */
export type AgentNotice =
  | { readonly kind: 'cardExpired' }
  | { readonly kind: 'modelSet'; readonly model: string | null }
  | { readonly kind: 'effortSet'; readonly effort: CodeEffort | null }
  | { readonly kind: 'commandUsage' }
  /** The model or effort was changed while the turn ran: the running turn keeps its own, the next one uses it. */
  | { readonly kind: 'afterTurn' };

/** A `/model` or `/effort` command typed in the composer: what it sets (null: the defaults), or how to use it. */
export type SessionCommand =
  | { readonly kind: 'model'; readonly value: string | null }
  | { readonly kind: 'effort'; readonly value: CodeEffort | null }
  | { readonly kind: 'usage' };

/**
 * The composer's `/model` and `/effort`: `/model opus` (a Claude Code model by its id or name, or any model id),
 * `/effort high` (low, medium, high, max), `default` for either clears the pick. Anything else is not a command.
 */
export function sessionCommandOf(content: string): SessionCommand | null {
  const match = /^\s*\/(model|effort)(?:\s+(\S+))?\s*$/i.exec(content);
  if (match === null) return null;
  const word = (match[2] ?? '').trim();
  if (word === '') return { kind: 'usage' };
  const isDefault = word.toLowerCase() === 'default';
  if (match[1]?.toLowerCase() === 'effort') {
    const effort = CODE_EFFORTS.find((level) => level === word.toLowerCase());
    if (isDefault) return { kind: 'effort', value: null };
    return effort === undefined ? { kind: 'usage' } : { kind: 'effort', value: effort };
  }
  if (isDefault) return { kind: 'model', value: null };
  const claude = CLAUDE_CODE_MODELS.find(
    (model) => model.id.toLowerCase() === word.toLowerCase() || model.name.toLowerCase() === word.toLowerCase(),
  );
  return { kind: 'model', value: claude?.id ?? word };
}

/**
 * Which `text` part of a streaming reply begins a stretch of words (its render document is opened then), decided the
 * way the api worker's ReplyTextDocs decides it (src/api/worker/reply-text-docs.ts): a text part at a new index begins
 * its stretch; sent again at the open stretch's index it ends it; a part of an ended stretch changes nothing. So a
 * re-attached reply's head, whose parts already hold the open stretch, still opens it when that part is sent again.
 */
export function textStretches(): { part(index: number): boolean } {
  let open: number | null = null;
  const ended = new Set<number>();
  return {
    part(index) {
      if (ended.has(index)) return false;
      if (open === index) {
        open = null;
        ended.add(index);
        return false;
      }
      if (open !== null) ended.add(open);
      open = index;
      return true;
    },
  };
}

export function createAgentController(options: AgentControllerOptions): AgentController {
  const { api, backend, markdown } = options;
  let state: AgentState = INITIAL;
  const listeners = new Set<() => void>();
  let turn: WorkspaceAgentTurn | null = null;
  /** Stops the running turn and waits until it has ended (resend, rewind). */
  const stopped = async (): Promise<void> => {
    turn?.cancel();
    await new Promise<void>((resolve) => {
      const done = (): void => {
        if (turn !== null) return;
        listeners.delete(done);
        resolve();
      };
      listeners.add(done);
      done();
    });
  };
  /** The reply key each of the person's messages sent from this page went with (a rewind to before them names it). */
  const replyKeys = new Map<string, string>();
  /**
   * The id the server knows the turn of message `at` by. A reply's own; the person's words: their reply's (words sent
   * from this page have only the page's key, which the server never saw), or the reply key they were sent with when no
   * reply row came yet (stopped first), else their own (`<turn>:in`).
   */
  const serverIdOf = (at: number): string | undefined => {
    const message = state.messages[at];
    if (message?.role !== 'user') return message?.id;
    const next = state.messages[at + 1];
    if (next?.role === 'assistant') return next.id;
    return replyKeys.get(messageKey(message)) ?? message.id;
  };
  /** Turns this controller stopped following (`dispose`): they run on, and their ending changes nothing here. */
  const detached = new WeakSet<WorkspaceAgentTurn>();
  const watched = new Map<string, () => void>();
  let offPrompts: (() => void) | null = null;
  let disposed = false;

  /**
   * While a turn runs, listeners hear about changes at most every NOTIFY_RUNNING_MS (a reply's parts and its live
   * output arrive many times a second; React would commit for each). `state()` is always current; anything that is
   * not a running turn notifies at once, and ending the turn flushes what was waiting.
   */
  let pending: ReturnType<typeof setTimeout> | null = null;
  const notify = (): void => {
    pending = null;
    for (const listener of listeners) listener();
  };
  const set = (next: Partial<AgentState>): void => {
    if (disposed) return;
    state = { ...state, ...next };
    const messages = withQuestionGroups(expireStaleCards(state), state.questionDrafts);
    if (messages !== state.messages) state = { ...state, messages };
    if (state.running) {
      pending ??= setTimeout(notify, NOTIFY_RUNNING_MS);
      return;
    }
    if (pending !== null) clearTimeout(pending);
    notify();
  };

  /** Follows the live output of each command part that streams. */
  const watchOutputs = (parts: readonly MessagePart[]): void => {
    for (const part of parts) {
      if (part.type !== 'command' || watched.has(part.streamId)) continue;
      const source = backend.commandOutput(part.streamId);
      if (!source) continue;
      const { streamId } = part;
      watched.set(
        streamId,
        source.subscribe((data) => {
          set({ outputs: { ...state.outputs, [streamId]: (state.outputs[streamId] ?? '') + data } });
        }),
      );
    }
  };

  const replaceMessage = (key: string, update: (message: Message) => Message | null, append?: Message): void => {
    const matches = (message: Message): boolean => messageKey(message) === key || message.id === key;
    if (!state.messages.some(matches)) {
      if (append !== undefined) set({ messages: [...state.messages, append] });
      return;
    }
    set({
      messages: state.messages.flatMap((message) => {
        if (!matches(message)) return [message];
        const next = update(message);
        return next === null ? [] : [next];
      }),
    });
  };

  /** Replaces a part (found by its id) wherever it is. */
  const replacePart = (part: AgentPart): void => {
    set({
      messages: state.messages.map((message) =>
        message.parts?.some((candidate) => partId(candidate) === part.id) === true
          ? { ...message, parts: message.parts.map((candidate) => (partId(candidate) === part.id ? part : candidate)) }
          : message,
      ),
    });
  };

  /** A card found to be over (its answer was refused as gone): it reads expired wherever it is. */
  const expireCard = (id: string): void => {
    const expire = (part: MessagePart): MessagePart =>
      part.type === 'permission_request' && part.id === id && part.status === 'pending'
        ? { ...part, status: 'expired', decision: null }
        : part;
    set({
      messages: state.messages.map((message) =>
        message.parts?.some((part) => partId(part) === id) === true
          ? { ...message, parts: message.parts.map(expire) }
          : message,
      ),
      hostPrompts: state.hostPrompts.map((part) => expire(part) as PermissionRequestPart),
    });
  };

  const onEvent = (assistantKey: string, userKey: string, sessionId: string) => {
    /** The reply's stretches of words, as its render documents see them (the api worker's ./reply-text-docs.ts). */
    const stretches = textStretches();
    return (event: StreamLifecycleEvent): void => {
      switch (event.type) {
        case 'message.accepted':
          replaceMessage(userKey, () => ({ ...event.message, clientMessageId: userKey }));
          return;
        case 'message.created':
          replaceMessage(assistantKey, () => ({ ...event.message, clientMessageId: assistantKey }), {
            ...event.message,
            clientMessageId: assistantKey,
          });
          if ((event.message.parts?.length ?? 0) > 0)
            standingReply({ ...event.message, clientMessageId: assistantKey });
          return;
        case 'message.part':
          // A stretch of its words begins: its words stream into a render document of its own (src/app/message-parts).
          if (event.part.type === 'text' && stretches.part(event.index))
            markdown.openStream(textDocKey(assistantKey, event.index), sessionId);
          partArrived(assistantKey, event.index, event.part);
          return;
        case 'message.completed':
        case 'message.stopped':
          replaceMessage(assistantKey, () => ({ ...event.message, clientMessageId: assistantKey }), {
            ...event.message,
            clientMessageId: assistantKey,
          });
          return;
        case 'message.activity':
          set({ activity: event.activity === null ? null : { value: event.activity, receivedAt: Date.now() } });
          return;
        case 'message.error':
        case 'tool.request':
          return;
      }
    };
  };

  /** A part of the reply `assistantKey` arrived: it lands at its index, and what it starts (a steer, a command) runs. */
  const partArrived = (assistantKey: string, index: number, part: MessagePart): void => {
    replaceMessage(assistantKey, (message) => {
      const parts = [...(message.parts ?? [])];
      parts[index] = part;
      return { ...message, parts };
    });
    if (part.type === 'steer') steerSettled(part);
    watchOutputs([part]);
    if (part.type === 'file_edit' && part.status === 'applied') options.onFilesChanged?.([part.path]);
  };

  /**
   * A re-attached reply's head carries it as it stands (`snapshot`): its stretches of words are rendered at once (the
   * open one then streams on, `stretches`), and what its parts started is picked up as their events would have.
   */
  const standingReply = (message: Message): void => {
    void markdown.renderMessages(replyRenderItems([message], message.conversationId)).catch(() => undefined);
    const parts = message.parts ?? [];
    for (const part of parts) if (part.type === 'steer') steerSettled(part);
    watchOutputs(parts);
    const applied = parts.flatMap((part) =>
      part.type === 'file_edit' && part.status === 'applied' ? [part.path] : [],
    );
    if (applied.length > 0) options.onFilesChanged?.(applied);
  };

  const busy = (id: string, on: boolean): void => {
    const busyIds = new Set(state.busyIds);
    if (on) busyIds.add(id);
    else busyIds.delete(id);
    set({ busyIds });
  };

  /** The reply the running one's late messages start (the server's `carried`): followed once this turn ends. */
  let carried: { readonly replyId: string; readonly texts: string[] } | null = null;
  /** What a steer the server found no running reply for says: sent as a message once this page's turn is over. */
  const afterTurn: string[] = [];

  /** Puts words back in the composer (after what is already waiting to go there). */
  const giveBack = (text: string): void => {
    set({ prefill: state.prefill === null || state.prefill === '' ? text : `${state.prefill}\n\n${text}` });
  };

  /** The reply said where a message sent mid-turn went: landed, the next reply's, or back to the composer. */
  const steerSettled = (part: SteerPart): void => {
    const mine = state.steers.some((steer) => steer.id === part.id);
    if (part.status === 'queued') return;
    if (mine) set({ steers: state.steers.filter((steer) => steer.id !== part.id) });
    if (part.status === 'returned' && mine) giveBack(part.text);
    if (part.status === 'carried' && part.nextReplyId !== null) {
      if (carried?.replyId !== part.nextReplyId) carried = { replyId: part.nextReplyId, texts: [] };
      if (!carried.texts.includes(part.text)) carried.texts.push(part.text);
    }
  };

  /** A message sent while the turn runs: queued above the composer until the reply says where it went. */
  const steer = async (session: CodeSession, content: string): Promise<void> => {
    const queued: QueuedSteer = {
      id: uuidv7(),
      text: content,
      replyId: uuidv7(),
      sentAt: new Date().toISOString(),
      status: 'sending',
    };
    set({ steers: [...state.steers, queued], turnError: null });
    try {
      const result = await api.steerCodeMessage(session.id, {
        clientMessageId: queued.id,
        assistantClientMessageId: queued.replyId,
        content,
      });
      const waiting = state.steers.some((entry) => entry.id === queued.id);
      if (result.status === 'queued') {
        if (waiting)
          set({
            steers: state.steers.map((entry) => (entry.id === queued.id ? { ...entry, status: 'queued' } : entry)),
          });
        return;
      }
      // No reply runs there any more (it ended meanwhile): it goes as a message, once this page has seen the end.
      if (waiting) set({ steers: state.steers.filter((entry) => entry.id !== queued.id) });
      if (turn === null) await controller.send(content);
      else afterTurn.push(content);
    } catch (error) {
      set({ steers: state.steers.filter((entry) => entry.id !== queued.id), turnError: toApiErrorBody(error) });
      giveBack(content);
    }
  };

  /**
   * After a turn: the reply its late messages start is followed (the server starts it; asking for it here starts it if
   * the server has not yet), else what found no reply goes as a message; a message nobody said anything about (an
   * older server) goes back to the composer.
   */
  const afterTurnEnded = (sessionId: string): void => {
    const next = carried;
    carried = null;
    const unsettled = state.steers.filter((entry) => entry.status === 'queued');
    if (unsettled.length > 0) {
      set({ steers: state.steers.filter((entry) => entry.status !== 'queued') });
      giveBack(unsettled.map((entry) => entry.text).join('\n\n'));
    }
    if (state.notice?.kind === 'afterTurn') set({ notice: null });
    if (next !== null) {
      const text = next.texts.join('\n\n');
      const userKey = `${next.replyId}:steer`;
      const user: Message = {
        id: userKey,
        clientMessageId: userKey,
        conversationId: sessionId,
        role: 'user',
        content: text,
        status: 'complete',
        position: (state.messages.at(-1)?.position ?? 0) + 1,
        createdAt: new Date().toISOString(),
      };
      set({ messages: [...state.messages, user], running: true, turnError: null });
      void startReply(sessionId, next.replyId, userKey, { content: text });
      return;
    }
    const words = afterTurn.splice(0);
    if (words.length > 0) void controller.send(words.join('\n\n'));
  };

  /** A new session in the project (or, for a projectless chat, the caller's own start). */
  const startNew = (): Promise<CodeSession> =>
    options.startSession?.() ??
    api.startCodeSession(backend.projectId, {
      ...startSessionRequest(options.switches, { local: backend.kind === 'local' }),
      permissionMode: backend.kind === 'local' && options.permissionMode === 'bypass' ? 'ask' : options.permissionMode,
    });

  /** The page before `before` still belongs here: the same session is open and its history was not read again. */
  const stillBefore = (sessionId: string, before: string): boolean =>
    state.session?.id === sessionId && state.older === before;

  /** `options.prepare` for a page of history, never failing and never longer than `PREPARE_MS`. */
  const prepared = (messages: readonly Message[], sessionId: string): Promise<void> => {
    const prepare = options.prepare;
    if (prepare === undefined) return Promise.resolve();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, PREPARE_MS);
    });
    return Promise.race([prepare(messages, sessionId).catch(() => undefined), deadline]).finally(() => {
      clearTimeout(timer);
    });
  };

  /**
   * The page of history before `state.older`, drawn before it shows. Whether all `limit` messages it asked for came
   * and more are before them (a page cut short by its size holds long replies: enough for now).
   */
  const readOlder = async (limit: number): Promise<boolean> => {
    const session = state.session;
    const before = state.older;
    if (session === null || before === null || state.loadingOlder || state.status !== 'ready') return false;
    set({ loadingOlder: true, olderError: null });
    try {
      const page = await api.listCodeSessionMessages(session.id, { limit, before });
      // Another session opened meanwhile, or the history was read again: this page belongs to neither.
      if (!stillBefore(session.id, before)) return false;
      const known = new Set(state.messages.map(messageKey));
      const earlier = page.data.filter((message) => !known.has(messageKey(message)));
      await Promise.all([
        markdown.renderMessages(replyRenderItems(earlier, session.id)),
        prepared(earlier, session.id),
      ]);
      if (!stillBefore(session.id, before)) return false;
      set({ messages: [...earlier, ...state.messages], older: page.prevCursor, loadingOlder: false });
      return page.prevCursor !== null && page.data.length >= limit;
    } catch (error) {
      if (stillBefore(session.id, before)) set({ loadingOlder: false, olderError: toApiErrorBody(error) });
      return false;
    }
  };

  /** The rest of the first `HISTORY_LIMIT` messages, after the chat has shown its newest (`FILL_PAGES`). */
  const fill = async (): Promise<void> => {
    for (const limit of FILL_PAGES) if (!(await readOlder(limit))) return;
  };

  /** Which load is the newest: an older one's answer is dropped. */
  let loads = 0;
  let abandon: (() => void) | null = null;
  const load = (sessionId?: string): Promise<void> => {
    const ticket = ++loads;
    const abandoned = new Promise<void>((resolve) => {
      abandon = resolve;
    });
    return Promise.race([loadNewest(() => ticket === loads, sessionId), abandoned]);
  };

  let starting: Promise<void> | null = null;
  /** Finds or starts the session and loads its newest messages, then the ones before them (`fill`). */
  const loadNewest = async (wanted: () => boolean, sessionId?: string): Promise<void> => {
    set({ status: 'loading', error: null });
    try {
      const projectId = backend.projectId;
      const newest = (id: string) => api.listCodeSessionMessages(id, { limit: FIRST_PAGE });
      // A chat asked for by id: its messages are asked for with it, not after it.
      const early = sessionId === undefined ? null : newest(sessionId);
      early?.catch(() => undefined);
      const sessions = sessionId === undefined ? await api.listCodeSessions(projectId, { limit: 50 }) : { data: [] };
      const matching = sessions.data.filter(
        (session) => session.toolHost === backend.toolHost && session.status !== 'closed',
      );
      const remembered = rememberedSession(projectId);
      const session =
        (sessionId === undefined ? undefined : await api.getCodeSession(sessionId)) ??
        matching.find((candidate) => candidate.id === remembered) ??
        matching.at(-1) ??
        (await startNew());
      const history = await (early ?? newest(session.id));
      if (!wanted()) return;
      rememberSession(projectId, session.id);
      // The newest reply's words, a document per stretch where its parts place them (src/app/message-parts); its info
      // line is read meanwhile and never waited for.
      void prepared(history.data, session.id);
      await markdown.renderMessages(replyRenderItems(history.data, session.id));
      if (!wanted()) return;
      if (backend.hostPermissions) {
        offPrompts?.();
        offPrompts = backend.hostPermissions.subscribe((part) => {
          set({ hostPrompts: [...state.hostPrompts, part] });
        });
        void backend.hostPermissions.setMode(session.permissionMode).catch(() => undefined);
      }
      for (const message of history.data) watchOutputs(message.parts ?? []);
      set({
        status: 'ready',
        session,
        messages: history.data,
        older: history.prevCursor,
        loadingOlder: false,
        olderError: null,
        choice: choiceOf(session),
        // A reply still running: its card is live, not stale (it is followed again just below).
        ...(session.answeringReplyId === undefined ? {} : { running: true }),
        reattached: session.answeringReplyId ?? null,
        reconnecting: false,
        // What was sent to the running reply and has not landed: queued again, as this page left it (the server keeps
        // it; the reply's `steer` part settles it).
        steers: session.answeringReplyId === undefined ? [] : queuedSteersOf(session),
      });
      // A reply still running (the page was reloaded while a card waits): show it as running and follow it again.
      if (session.answeringReplyId !== undefined) reattach(session, session.answeringReplyId);
      void fill();
    } catch (error) {
      if (wanted()) set({ status: 'error', error: toApiErrorBody(error) });
    }
  };

  /**
   * The open session's newest page read again in place of the transcript (another version of a message is on show):
   * drawn before it shows, as `load` does, with no loading state between. A failure shows as the turn error.
   */
  const reread = async (sessionId: string): Promise<void> => {
    try {
      const history = await api.listCodeSessionMessages(sessionId, { limit: HISTORY_LIMIT });
      await Promise.all([
        markdown.renderMessages(replyRenderItems(history.data, sessionId)),
        prepared(history.data, sessionId),
      ]);
      if (state.session?.id !== sessionId || turn !== null) return;
      for (const message of history.data) watchOutputs(message.parts ?? []);
      set({ messages: history.data, older: history.prevCursor, loadingOlder: false, olderError: null });
    } catch (error) {
      if (state.session?.id === sessionId) set({ turnError: toApiErrorBody(error) });
    }
  };

  /**
   * The versions (`Message.versions`) of the person's words on show, read from the session's newest page: words sent
   * again (an Edit, a Resend) are a new version of the ones they replaced. Only `versions` changes; nothing on failure
   * (the next open shows them).
   */
  const rereadVersions = async (sessionId: string): Promise<void> => {
    try {
      const page = await api.listCodeSessionMessages(sessionId, { limit: HISTORY_LIMIT });
      if (state.session?.id !== sessionId) return;
      const versions = new Map(
        page.data.flatMap((message) => (message.versions ? [[message.id, message.versions]] : [])),
      );
      if (versions.size === 0) return;
      set({
        messages: state.messages.map((message) => {
          const found = versions.get(message.id);
          return found === undefined || message.role !== 'user' ? message : { ...message, versions: found };
        }),
      });
    } catch {
      // The navigator shows when the chat opens again.
    }
  };

  /**
   * A reply the session was already answering when the page opened (its id is the run key): followed again, as it
   * stands (`snapshot`: its parts so far in one head, then what comes after), so the card that waits stays and Stop
   * works; the reply never empties and grows back from its first event. A client-hosted session's calls are
   * run by the page that started them, so this page follows that reply on the server's stream without its local host
   * (nothing is run twice): it shows, and Stop cancels it.
   */
  const reattach = (session: CodeSession, replyId: string): void => {
    if (turn !== null) return;
    set({ running: true, turnError: null });
    const request: SendCodeMessageRequest = {
      clientMessageId: `${replyId}:reattach`,
      assistantClientMessageId: replyId,
      content: '',
      liveActivity: true,
      // The reply as it stands in one head, then only what comes after (never its every event since it began).
      snapshot: true,
    };
    void follow({
      sessionId: session.id,
      assistantKey: replyId,
      userKey: request.clientMessageId,
      request,
      open: (sent, onEvents) =>
        backend.kind === 'local'
          ? api.sendCodeMessage(session.id, sent, { onEvent: onEvents })
          : backend.startTurn(session.id, sent, onEvents),
      resumable: true,
      resumes: 0,
    });
  };

  /** A new reply: the person's message (or the one late messages start) sent through the workspace backend. */
  const startReply = (
    sessionId: string,
    assistantKey: string,
    userKey: string,
    request: {
      readonly content: string;
      readonly context?: CodeMessageContext;
      readonly attachmentIds?: readonly string[];
    },
  ): Promise<void> =>
    follow({
      sessionId,
      assistantKey,
      userKey,
      request: {
        clientMessageId: userKey,
        assistantClientMessageId: assistantKey,
        content: request.content,
        // This page reads what the turn does between its parts (../views/status/TurnStatus.tsx).
        liveActivity: true,
        ...(state.choice.modelId === null ? {} : { modelId: state.choice.modelId }),
        ...(state.choice.effort === null ? {} : { effort: state.choice.effort }),
        ...(request.context === undefined ? {} : { context: request.context }),
        ...(request.attachmentIds === undefined ? {} : { attachmentIds: request.attachmentIds }),
      },
      open: (sent, onEvents) => backend.startTurn(sessionId, sent, onEvents),
      // The server runs it (the same reply id sent again re-attaches); this page's own host runs a local turn's tools.
      resumable: backend.kind === 'server',
      resumes: 0,
    });

  /**
   * A reply's streams end: each stretch of its words (and its own document) with its final text when it completed,
   * else with what arrived (src/app/message-parts).
   */
  const closeStreams = (assistantKey: string, final?: Message): void => {
    const live = state.messages.find((message) => messageKey(message) === assistantKey);
    const parts = final?.parts ?? live?.parts ?? [];
    parts.forEach((part, index) => {
      if (part.type === 'text')
        markdown.closeStream?.(textDocKey(assistantKey, index), final === undefined ? undefined : part.text);
    });
    if (final === undefined) markdown.closeStream?.(assistantKey);
    else markdown.closeStream?.(assistantKey, placesWords(final) ? '' : final.content);
  };

  /** The reply followed now when it can be followed again (`Run.resumable`), with its stream; null otherwise. */
  let following: { readonly run: Run; readonly turn: WorkspaceAgentTurn } | null = null;
  /** Stop was pressed while the reply reconnects: sent as soon as it is followed again. */
  let stopWanted = false;
  /** No reply is followed or waited for here (read through a call: awaits change it). */
  const idle = (): boolean => turn === null;
  /** Wakes the reconnect poll now (the page came back, the network did); null while no reply reconnects. */
  let wakeReconnect: (() => void) | null = null;

  /**
   * Streams a reply into the conversation until it ends (a new one from `send`, or one re-attached on load). When its
   * stream is lost (a transport failure, never a terminal event from the server) a resumable reply reconnects
   * (`reconnect`) instead of ending in the turn error: the run goes on on the server either way.
   */
  const follow = async (run: Run): Promise<void> => {
    watchPage();
    const { sessionId, assistantKey, userKey } = run;
    markdown.openStream(assistantKey, sessionId);
    const handle = onEvent(assistantKey, userKey, sessionId);
    /**
     * What this stream said: anything (`heard`; a re-attach that hears nothing counts toward `MAX_SILENT_RESUMES`), and
     * how the reply ended (`ended`: completed, stopped, or its own error).
     */
    const said = { heard: false, ended: false };
    let current: WorkspaceAgentTurn | null = null;
    const onEvents = (event: StreamLifecycleEvent): void => {
      // Followed again after a lost stream: it is back (the line says what the turn does again).
      if (!said.heard && state.reconnecting) set({ reconnecting: false });
      said.heard = true;
      if (event.type === 'message.completed' || event.type === 'message.stopped' || event.type === 'message.error')
        said.ended = true;
      handle(event);
      // Stop pressed while it reconnected: the reply is named again, so the stop can go now.
      if (event.type === 'message.created' && stopWanted) {
        stopWanted = false;
        current?.cancel();
      }
    };
    current = run.open(run.request, onEvents);
    const live = current;
    turn = live;
    following = run.resumable ? { run, turn: live } : null;
    const losable = (error: ApiErrorBody): boolean =>
      run.resumable &&
      !said.ended &&
      TRANSPORT_FAILURES.has(error.code) &&
      (said.heard || run.resumes < MAX_SILENT_RESUMES);
    /**
     * Refused before the server said anything (2026-12-13): the person's
     * words go back in the composer and the message it put in the conversation leaves; the error says why.
     */
    const giveBack = (error: ApiErrorBody): void => {
      if (said.heard || error.code === 'cancelled' || run.request.snapshot === true) return;
      const words = run.request.content;
      set({
        messages: state.messages.filter((message) => {
          const key = messageKey(message);
          return key !== userKey && key !== assistantKey;
        }),
        ...(words.trim() === ''
          ? {}
          : { prefill: state.prefill === null || state.prefill === '' ? words : `${state.prefill}\n\n${words}` }),
      });
    };
    /** How the stream ended, shown; or, when it was lost while the reply runs on, the loss (it reconnects below). */
    const settle = async (): Promise<ApiErrorBody | null> => {
      try {
        const outcome = await live.done;
        // Left (the view went away): the reply runs on, and the view that comes back re-attaches to it.
        if (detached.has(live)) return null;
        if (outcome.kind === 'error' && losable(outcome.error)) return outcome.error;
        if (outcome.kind === 'error') {
          closeStreams(assistantKey);
          giveBack(outcome.error);
          if (outcome.error.code !== 'cancelled') set({ turnError: outcome.error });
          if (outcome.partial) {
            const partial = { ...outcome.partial, clientMessageId: assistantKey };
            replaceMessage(assistantKey, () => partial, partial);
          }
        } else {
          const final = { ...outcome.message, clientMessageId: assistantKey };
          closeStreams(assistantKey, final);
          replaceMessage(assistantKey, () => final, final);
        }
      } catch (error) {
        if (detached.has(live)) return null;
        const body = toApiErrorBody(error);
        if (losable(body)) return body;
        closeStreams(assistantKey);
        giveBack(body);
        set({ turnError: body });
      }
      return null;
    };
    const lost = await settle();
    if (turn === live) turn = null;
    if (following?.turn === live) following = null;
    if (detached.has(live)) return;
    if (lost === null) {
      stopWanted = false;
      set({ running: false, activity: null, reconnecting: false });
      afterTurnEnded(sessionId);
      return;
    }
    await reconnect({ ...run, resumes: said.heard ? 1 : run.resumes + 1 }, lost);
  };

  /**
   * The reply's stream was lost (`lost`) while it runs on on the server: it shows "Reconnecting…", the engine is asked
   * for the session (1, 2, 4, 8 s, then every 10 s; its `Retry-After` when longer; at once when the page or the network
   * comes back) until it answers, then the reply is followed again as it stands (the same reply id with `snapshot`:
   * never a second turn; a reply that ended meanwhile comes with its end). Only a refusal that is no transport failure
   * ends it with the turn error. While it waits it is the turn (Stop is sent once it is followed again; leaving ends
   * the wait, as it leaves any reply).
   */
  const reconnect = async (run: Run, lost: ApiErrorBody): Promise<void> => {
    let waking: (() => void) | null = null;
    const waiting: WorkspaceAgentTurn = {
      docId: run.assistantKey,
      // Never awaited: `follow` awaits the streams, and this is no stream.
      done: new Promise<StreamOutcome>(() => undefined),
      cancel: () => {
        stopWanted = true;
      },
      detach: () => waking?.(),
    };
    turn = waiting;
    // Left (the view went away, another session opened): the reply runs on, and a view that opens it re-attaches.
    const left = (): boolean => disposed || detached.has(waiting);
    const gone = (): boolean => left() || turn !== waiting;
    set({ reconnecting: true, activity: null });
    let attempt = run.resumes - 1;
    let retryAfterMs = lost.retryAfterMs;
    let session: CodeSession | null = null;
    try {
      while (session === null) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, reconnectDelayMs(Math.max(attempt, 0), retryAfterMs));
          waking = () => {
            clearTimeout(timer);
            resolve();
          };
          wakeReconnect = waking;
        });
        if (gone()) return;
        try {
          session = await api.getCodeSession(run.sessionId);
        } catch (error) {
          if (gone()) return;
          const body = toApiErrorBody(error);
          if (!TRANSPORT_FAILURES.has(body.code)) {
            // A refusal (signed out, the session gone): the reply's end is not known here; say why.
            turn = null;
            stopWanted = false;
            closeStreams(run.assistantKey);
            set({ running: false, activity: null, reconnecting: false, turnError: body });
            afterTurnEnded(run.sessionId);
            return;
          }
          attempt += 1;
          retryAfterMs = body.retryAfterMs;
        }
      }
      if (gone()) return;
    } finally {
      wakeReconnect = null;
    }
    turn = null;
    const answering = session.answeringReplyId;
    if (answering === undefined || answering === run.assistantKey) {
      // Still running, or it ended meanwhile (its end comes in the head), or it never reached the server (it starts).
      await follow({ ...run, request: { ...run.request, snapshot: true } });
      return;
    }
    // It ended and another reply runs now (one its late messages started, or another device's): it shows as saved, and
    // the running one is followed.
    await settleFromHistory(run);
    // Unless the person sent something meanwhile (a turn of its own now).
    if (left() || !idle()) return;
    stopWanted = false;
    set({ running: false, activity: null, reconnecting: false });
    afterTurnEnded(run.sessionId);
    // `reattach` follows nothing when `afterTurnEnded` already follows a reply.
    if (state.session?.id === session.id) reattach(session, answering);
  };

  /** A reply that ended while this page could not follow it: its saved version replaces what the page holds. */
  const settleFromHistory = async (run: Run): Promise<void> => {
    try {
      const page = await api.listCodeSessionMessages(run.sessionId, { limit: HISTORY_LIMIT });
      const saved = page.data.find(
        (message) =>
          message.replyId === run.assistantKey ||
          messageKey(message) === run.assistantKey ||
          message.id === run.assistantKey,
      );
      if (saved === undefined) {
        closeStreams(run.assistantKey);
        return;
      }
      const final = { ...saved, clientMessageId: run.assistantKey };
      await markdown.renderMessages(replyRenderItems([final], run.sessionId)).catch(() => undefined);
      closeStreams(run.assistantKey, final);
      replaceMessage(run.assistantKey, () => final, final);
    } catch {
      closeStreams(run.assistantKey);
    }
  };

  /**
   * The page came back (shown again after `RESUME_HIDDEN_MS` or more, restored from the back/forward cache) or the
   * network did: a reply waiting to reconnect asks at once, and a reply still followed is followed again as it stands
   * (iOS drops a backgrounded page's connections, often without failing the read, so the stream may be dead and
   * silent).
   */
  const pageReturned = (stale: boolean): void => {
    if (wakeReconnect !== null) {
      wakeReconnect();
      return;
    }
    const live = following;
    if (!stale || disposed || live === null) return;
    if (turn !== live.turn) return;
    detached.add(live.turn);
    turn = null;
    following = null;
    live.turn.detach();
    void follow({ ...live.run, request: { ...live.run.request, snapshot: true }, resumes: 0 });
  };

  let offPage: (() => void) | null = null;
  /** Watches the page's visibility, the back/forward cache and the network for `pageReturned` (once). */
  const watchPage = (): void => {
    if (offPage !== null || typeof document === 'undefined' || typeof window === 'undefined') return;
    let hiddenAt: number | null = document.visibilityState === 'hidden' ? Date.now() : null;
    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') {
        hiddenAt ??= Date.now();
        return;
      }
      const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      pageReturned(away >= RESUME_HIDDEN_MS);
    };
    const onShow = (event: PageTransitionEvent): void => {
      if (event.persisted) pageReturned(true);
    };
    const onOnline = (): void => {
      pageReturned(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onShow);
    window.addEventListener('online', onOnline);
    offPage = () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onShow);
      window.removeEventListener('online', onOnline);
      offPage = null;
    };
  };

  /** Stops following the running reply (it runs on, on the server) so another chat can open. */
  const leaveTurn = (): void => {
    if (turn === null) return;
    detached.add(turn);
    turn.detach();
    turn = null;
    set({ running: false, activity: null, reconnecting: false, steers: [], turnError: null, busyIds: new Set() });
  };

  const controller: AgentController = {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    start() {
      disposed = false;
      // One start at a time (a remount while it runs joins it, so a project never gets two new sessions).
      starting ??= load().finally(() => {
        starting = null;
      });
      return starting;
    },

    async loadOlder() {
      await readOlder(HISTORY_LIMIT);
    },

    abandonLoad() {
      loads += 1;
      abandon?.();
    },

    async open(sessionId, prefill) {
      disposed = false;
      if (starting !== null) await starting;
      if (turn !== null) return;
      await load(sessionId);
      if (prefill !== undefined && state.session?.id === sessionId) set({ prefill });
    },

    async switchTo(sessionId) {
      // The open one, unless another was being opened in its place (`abandonLoad`): then it is read again.
      if (state.session?.id === sessionId && state.status === 'ready') return;
      leaveTurn();
      await controller.open(sessionId);
    },

    async newSession() {
      disposed = false;
      if (starting !== null) await starting;
      // A reply running here runs on in its own chat (as `switchTo` leaves it), not in the new one.
      leaveTurn();
      try {
        const created = await startNew();
        await load(created.id);
      } catch (error) {
        set({ turnError: toApiErrorBody(error) });
      }
    },

    async renameSession(title) {
      const session = state.session;
      const next = title.trim();
      if (!session || next === '' || next === session.title) return;
      try {
        set({ session: await api.updateCodeSession(session.id, { title: next }) });
      } catch (error) {
        set({ turnError: toApiErrorBody(error) });
      }
    },

    async setPinned(pinned) {
      const session = state.session;
      if (!session || ((session.pinnedAt ?? null) !== null) === pinned) return;
      try {
        set({ session: await api.updateCodeSession(session.id, { pinned }) });
      } catch (error) {
        set({ turnError: toApiErrorBody(error) });
      }
    },

    async setLimits(patch) {
      const session = state.session;
      if (!session) return;
      set({ session: await api.updateCodeSession(session.id, patch) });
    },

    async setChatSettings(patch) {
      const session = state.session;
      if (!session) return;
      set({ session: await api.updateCodeSession(session.id, patch) });
    },

    clearPrefill() {
      if (state.prefill !== null) set({ prefill: null });
    },

    async send(content, context, attachments = []) {
      const session = state.session;
      if (!session || content.trim() === '') return;
      // `/model <name>` and `/effort <level>` set the session's pick (what its pickers show and its later messages ask
      // for) instead of being sent (2026-11-28: a Claude Code session's slash commands map onto the pickers).
      const command = sessionCommandOf(content);
      if (command !== null) {
        if (command.kind === 'usage') {
          set({ notice: { kind: 'commandUsage' }, turnError: null });
          return;
        }
        try {
          const patch = command.kind === 'model' ? { modelId: command.value } : { effort: command.value };
          set({
            session: await api.updateCodeSession(session.id, patch),
            turnError: null,
            notice: state.running
              ? { kind: 'afterTurn' }
              : command.kind === 'model'
                ? { kind: 'modelSet', model: command.value }
                : { kind: 'effortSet', effort: command.value },
          });
        } catch (error) {
          set({ turnError: toApiErrorBody(error) });
        }
        return;
      }
      // While a turn runs: a steer of it (it lands between the agent's steps).
      if (turn !== null) {
        await steer(session, content);
        return;
      }
      const userKey = uuidv7();
      const assistantKey = uuidv7();
      const now = new Date().toISOString();
      const user: Message = {
        id: userKey,
        clientMessageId: userKey,
        conversationId: session.id,
        role: 'user',
        content,
        status: 'complete',
        position: (state.messages.at(-1)?.position ?? 0) + 1,
        createdAt: now,
        // Its files show with it at once (and go again with a Resend before the server's echo).
        ...(attachments.length === 0
          ? {}
          : {
              parts: [
                { type: 'text', text: content },
                ...attachments.map((attachment) => ({ type: 'attachment' as const, attachment })),
              ],
            }),
      };
      replyKeys.set(userKey, assistantKey);
      set({ messages: [...state.messages, user], running: true, turnError: null, notice: null, hostPrompts: [] });
      await startReply(session.id, assistantKey, userKey, {
        content,
        ...(context === undefined ? {} : { context }),
        ...(attachments.length === 0 ? {} : { attachmentIds: attachments.map((attachment) => attachment.id) }),
      });
    },

    async act(action) {
      const session = state.session;
      if (!session) return;
      if (action.kind === 'stop') {
        turn?.cancel();
        return;
      }
      // A question card's answer is the person's reply, in words: the picked choices' labels, else what they typed.
      // The server marks the card answered by it (server/features/sessions/question-parts.ts) and the reply resumes the
      // turn, for a native `ask_user` and a Claude Code session's questions alike (2026-11-28).
      if (action.kind === 'answer') {
        // Questions asked together are answered together (./question-groups.ts): each card's answer is saved, and the
        // last one sends them all in one message, so the turn never resumes with only some of them (2026-11-28). A
        // single open card sends at once, as before.
        const text = action.text?.trim() ?? '';
        const drafts: QuestionDrafts = {
          ...state.questionDrafts,
          [action.questionId]: { optionIds: text === '' ? action.optionIds : [], text: text === '' ? null : text },
        };
        const group = openGroupOf(state.messages, action.questionId);
        if (group.length === 0) return;
        if (group.some((part) => drafts[part.id] === undefined)) {
          set({ questionDrafts: drafts });
          return;
        }
        const answers = group.map((part) => ({
          question: part.question,
          words: answerWords(part, drafts[part.id] ?? { optionIds: [], text: null }),
        }));
        if (answers.some((answer) => answer.words === '')) return;
        const sent = new Set(group.map((part) => part.id));
        // The cards read answered at once (the server marks them so from the reply too), so none is sent twice.
        set({
          questionDrafts: Object.fromEntries(Object.entries(drafts).filter(([id]) => !sent.has(id))),
          messages: state.messages.map((message) =>
            message.parts?.some((part) => part.type === 'question' && sent.has(part.id)) === true
              ? {
                  ...message,
                  parts: message.parts.map((part) =>
                    part.type === 'question' && sent.has(part.id)
                      ? { ...part, status: 'answered' as const, answer: drafts[part.id] ?? null }
                      : part,
                  ),
                }
              : message,
          ),
        });
        await controller.send(group.length === 1 ? (answers[0]?.words ?? '') : answersMessage(answers));
        return;
      }
      // Busy marks go by the part's id (a checkpoint part's id is not its checkpoint's).
      const id = busyIdOf(action, state);
      busy(id, true);
      try {
        const local = action.kind === 'permission' ? state.hostPrompts.find((part) => part.id === id) : undefined;
        if (action.kind === 'permission' && local && backend.hostPermissions) {
          await backend.hostPermissions.answer(id, action.decision);
          set({
            hostPrompts: state.hostPrompts.map((part) => (part.id === id ? answeredPart(part, action.decision) : part)),
          });
          return;
        }
        if (action.kind === 'restore' && backend.restoreCheckpoint) {
          const checkpoint = checkpointsOf(state).find((part) => part.checkpointId === action.checkpointId);
          await backend.restoreCheckpoint(action.checkpointId);
          if (checkpoint) replacePart({ ...checkpoint, restoredAt: new Date().toISOString() });
          return;
        }
        const result = await api.actOnCodePart(session.id, action);
        // A subagent card's action answers the subagent (the crew bar re-reads it from `code.crew`): no part changes.
        if (result === null || 'subagentId' in result) return;
        if ('checkpoint' in result) {
          replacePart(result.checkpoint);
          options.onFilesChanged?.([...result.restored, ...result.deleted]);
        } else {
          replacePart(result);
          if (result.type === 'file_edit' && result.status === 'applied') options.onFilesChanged?.([result.path]);
        }
      } catch (error) {
        const body = toApiErrorBody(error);
        // The turn had already ended (the server no longer holds the card): it is expired, not a failure to retry.
        if (action.kind === 'permission' && (body.code === 'not_found' || body.code === 'conflict')) {
          expireCard(id);
          set({ notice: { kind: 'cardExpired' } });
        } else set({ turnError: body });
      } finally {
        busy(id, false);
      }
    },

    stop() {
      turn?.cancel();
    },

    async setMode(mode) {
      const session = state.session;
      if (!session) return;
      set({ session: { ...session, permissionMode: mode }, modeRefused: null });
      try {
        const updated = await api.updateCodeSession(session.id, { permissionMode: mode });
        set({ session: updated });
        await backend.hostPermissions?.setMode(mode);
      } catch (error) {
        const body = toApiErrorBody(error);
        // Above the ceiling: the session stays in its mode and the picker says why (never a silent lowering).
        if (body.code === 'forbidden') set({ session, modeRefused: mode });
        else set({ session, turnError: body });
      }
    },

    async closeSession() {
      const session = state.session;
      if (!session || turn !== null) return;
      try {
        set({ session: await api.updateCodeSession(session.id, { status: 'closed' }), turnError: null });
      } catch (error) {
        set({ turnError: toApiErrorBody(error) });
      }
    },

    async clear() {
      const session = state.session;
      if (!session || turn !== null || api.clearCodeSession === undefined) return;
      try {
        await api.clearCodeSession(session.id);
      } catch (error) {
        set({ turnError: toApiErrorBody(error) });
        return;
      }
      // The transcript reads again: its earlier messages come back behind the divider.
      await controller.open(session.id);
    },

    prefill(text) {
      set({ prefill: text });
    },

    async resend(content) {
      if (turn !== null) await stopped();
      await controller.send(content);
    },

    async resendFrom(messageId, content, restore = 'conversation') {
      const matches = (message: Message): boolean => message.id === messageId || messageKey(message) === messageId;
      const words = state.messages.find(matches);
      if (words?.role !== 'user' || content.trim() === '') return false;
      // The files they carried go again with them, resent as they were or edited.
      const attachments = partsOfType(words, 'attachment').map((part) => part.attachment);
      const session = state.session;
      if (turn !== null) await stopped();
      set({ turnError: null });
      await controller.rewind(messageId, restore);
      // Refused, or nothing went back: the words are never sent on top of the turn they replace.
      if (state.turnError !== null || state.messages.some(matches)) return false;
      // Sent: the answer is not waited for (the reply streams in as any other). The words are a new version of the ones
      // they replace: once the reply ends, the navigator ‹n/m› shows on them.
      void controller.send(content, undefined, attachments).then(() => {
        if (session !== null) void rereadVersions(session.id);
      });
      return true;
    },

    async switchVersion(versionId) {
      const session = state.session;
      if (!session || turn !== null || api.switchCodeMessageVersion === undefined) return;
      set({ turnError: null });
      try {
        await api.switchCodeMessageVersion(session.id, versionId);
      } catch (error) {
        set({ turnError: toApiErrorBody(error) });
        return;
      }
      // The chosen version and what followed it, read again in place (no loading state between the two).
      await reread(session.id);
    },

    async rate(messageId, value, reason) {
      const session = state.session;
      if (!session || api.setCodeMessageFeedback === undefined) return;
      const before = state.messages.find((message) => message.id === messageId);
      if (before?.role !== 'assistant') return;
      const rated = (feedback: Message['feedback']): void => {
        set({
          messages: state.messages.map((message) => {
            if (message.id !== messageId) return message;
            const { feedback: _old, ...rest } = message;
            return feedback === undefined ? rest : { ...rest, feedback };
          }),
        });
      };
      rated(value === null ? undefined : { value, reason: value === 'down' ? reason : null });
      try {
        await api.setCodeMessageFeedback(session.id, messageId, { value, reason });
      } catch (error) {
        rated(before.feedback);
        set({ turnError: toApiErrorBody(error) });
      }
    },

    async regenerate(messageId) {
      const at = state.messages.findIndex((message) => message.id === messageId || messageKey(message) === messageId);
      const asked = state.messages[at - 1];
      if (at < 0 || asked?.role !== 'user') return;
      if (turn === null) await controller.rewind(messageId);
      // A refusal to rewind shows as the turn error: the words are not sent twice over the same turn.
      if (state.turnError !== null) return;
      await controller.resend(asked.content);
    },

    async retry() {
      const last = state.messages.findLast((message) => message.role === 'user');
      if (last === undefined) return;
      set({ turnError: null });
      await controller.resend(last.content);
    },

    async fork(messageId) {
      const session = state.session;
      if (!session) return false;
      const at = state.messages.findIndex((message) => message.id === messageId || messageKey(message) === messageId);
      const message = state.messages[at];
      if (message === undefined) return false;
      const turnOf = message.role === 'assistant' ? message : state.messages.slice(0, at).findLast(isReply);
      if (turnOf === undefined) return false;
      try {
        const forked = await api.forkCodeSession(session.id, { turnId: turnOf.id, stepIndex: null });
        // The fork answers with the model and effort its source was set to.
        rememberChoice(forked.sessionId, state.choice);
        await controller.open(forked.sessionId);
        return true;
      } catch (error) {
        set({ turnError: toApiErrorBody(error) });
        return false;
      }
    },

    async rewind(messageId, restore) {
      const session = state.session;
      if (!session) return;
      // Stop, then rewind, as one action (the server refuses a rewind while a reply runs).
      if (turn !== null) {
        if (restore === undefined) return;
        await stopped();
      }
      const at = state.messages.findIndex((message) => message.id === messageId || messageKey(message) === messageId);
      if (at < 0) return;
      // The turn starts at the person's words before the reply.
      const start = state.messages[at]?.role === 'assistant' && state.messages[at - 1]?.role === 'user' ? at - 1 : at;
      busy(messageId, true);
      try {
        if (backend.restoreCheckpoint) {
          const checkpoint = state.messages
            .slice(start)
            .flatMap((message) => agentParts(message))
            .find((part): part is CheckpointPart => part.type === 'checkpoint');
          if (restore !== 'conversation') {
            if (!checkpoint) return;
            await backend.restoreCheckpoint(checkpoint.checkpointId);
            options.onFilesChanged?.(checkpoint.files);
          }
          if (restore !== 'files') set({ messages: state.messages.slice(0, start) });
          return;
        }
        const id = serverIdOf(at) ?? messageId;
        const result =
          restore === undefined
            ? await api.rewindCodeSession(session.id, id)
            : await api.rewindCodeSession(session.id, id, { restore });
        if (restore !== 'files') set({ messages: state.messages.slice(0, start) });
        options.onFilesChanged?.([...result.restored, ...result.deleted]);
      } catch (error) {
        set({ turnError: toApiErrorBody(error) });
      } finally {
        busy(messageId, false);
      }
    },

    setChoice(patch) {
      const choice = { ...state.choice, ...patch };
      // Mid-turn the running turn keeps what it started with; the notice says when this applies.
      set({ choice, ...(state.running ? { notice: { kind: 'afterTurn' } as const } : {}) });
      const session = state.session;
      if (session === null) return;
      rememberChoice(session.id, choice);
      // On the session too, so every device opens it with this choice (a server older than the field: the device only).
      if (holdsChoice(session)) {
        void api
          .updateCodeSession(session.id, {
            ...(patch.modelId === undefined ? {} : { modelId: patch.modelId }),
            ...(patch.effort === undefined ? {} : { effort: patch.effort }),
          })
          .catch(() => undefined);
      }
    },

    dispose() {
      if (pending !== null) clearTimeout(pending);
      pending = null;
      // Leaving never stops a reply (only Stop does): this view stops following it, and the turn runs on. A view that
      // opens the session again re-attaches to it (`answeringReplyId`) and shows what it missed.
      if (turn !== null) {
        detached.add(turn);
        turn.detach();
      }
      turn = null;
      following = null;
      wakeReconnect = null;
      offPage?.();
      offPrompts?.();
      for (const off of watched.values()) off();
      watched.clear();
      // Listeners stay: React re-subscribes, and a controller started again (Strict Mode's remount) works on.
      disposed = true;
    },
  };
  return controller;
}

/** The part an action is about, for its busy mark (a checkpoint part's id is not its checkpoint's). */
function busyIdOf(action: Exclude<AgentPartAction, { readonly kind: 'stop' }>, state: AgentState): string {
  switch (action.kind) {
    case 'permission':
      return action.requestId;
    case 'edit':
      return action.editId;
    case 'restore':
      return checkpointsOf(state).find((part) => part.checkpointId === action.checkpointId)?.id ?? action.checkpointId;
    case 'answer':
      return action.questionId;
    case 'review':
      return action.partId;
    case 'subagent':
      return action.subagentId;
  }
}
