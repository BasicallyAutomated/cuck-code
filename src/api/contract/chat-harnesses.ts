/**
 * The chat's harnesses (2026-11-29): which agent program answers a chat's turns. ONE list (`listChatHarnesses`) is what the chat's
 * Harness menu, the Convert harness dialog, the model menu and Settings › Harnesses read, so a harness added later
 * shows up in all of them without touching any.
 *
 *   cuck-code    this app's own agent (any model, Auto routing, billed to the API pools); always available
 *   claude-code  the unmodified `claude` binary as a Claude account (a subscription signed in through its terminal,
 *                or an Anthropic key)
 *   opencode     `opencode serve` on an API-key or local-model account (never a subscription: docs/w0/A0.7)
 *   codex        OpenAI's `codex` CLI, built by the Codex lane (branch cc/codex-harness): until its server side is
 *                registered the list says it is unavailable (`not-built`)
 *
 * THE CONTRACT A NEW HARNESS FOLLOWS (the Codex lane reads this; the server half is
 * server/features/chat-harnesses/registry.ts):
 *
 *  1. Its id is in CHAT_HARNESS_IDS (`codex` is already here).
 *  2. It declares how it signs in, as a list of `ChatHarnessSignInMethod`s:
 *     - `none`: nothing to sign in (this app's agent);
 *     - `api-key`: it runs on the person's key accounts of `vendors` (Settings › My AI accounts adds them);
 *     - `terminal`: its CLI's OWN sign-in, run in a terminal on this server's machine under an account of
 *       `accountKind` (that account's own folder), which the page proxies: the link it prints becomes a button, the
 *       code it asks for a text field (Settings › Harnesses, the generic `…ChatHarnessSignIn…` endpoints below with the
 *       harness's id). Claude Code is `{ kind: 'terminal', accountKind: 'claude-subscription', vendor: 'anthropic' }`;
 *       Codex is `{ kind: 'terminal', accountKind: 'chatgpt-subscription', vendor: 'openai-compatible' }` (the Codex
 *       lane adds `chatgpt-subscription` to `AiAccountKind`). "Add an account" in the settings section creates an
 *       account of that kind and vendor (`createAiAccount`, scope `person`, no secret).
 *  3. Its server side registers ONE `ChatHarnessRuntime` (describe, the account a turn runs as, the turn, and its
 *     terminal sign-in when it has one). The list, the runs-on switch and the sign-in endpoints find it there.
 *  4. Its import source, when it has one, registers ONE `HarnessImportProvider` (what it finds on this machine, where
 *     each project's files are, and its chats, instructions and config as a transfer bundle: format v1 of
 *     ./claude-transfer.ts). Import › Import from other harness lists it (`listHarnessImportSources`)
 *     and imports through `createCodeImport` with `{ kind: 'harness', harness, project }`.
 *
 * A chat picks its harness with `setCodeSessionRunsOn({ harness })` (./code.ts): the same endpoint, the same rule that
 * a pick made while a reply runs takes over when that reply ends. Converting keeps the transcript, its approvals and
 * its costs here; what the new harness is told of the conversation is `ChatHarness.carries` (the per-session "Carry
 * the conversation" switch turns the summary off).
 */
import type { AiAccountKind } from './accounts.ts';
import type { ClaudeSignInProgress, OpenClaudeSignInTerminalRequest, SendClaudeSignInCodeRequest } from './accounts.ts';
import type { CodeTerminal } from './code.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { ModelVendor } from './models.ts';

/** Every harness a chat can run on, in the order the menus list them. */
export const CHAT_HARNESS_IDS = ['cuck-code', 'claude-code', 'opencode', 'codex'] as const;
export type ChatHarnessId = (typeof CHAT_HARNESS_IDS)[number];

/** The harnesses that are another program (each a `ChatHarnessRuntime` on the server but Claude Code, built in). */
export type ExternalChatHarnessId = Exclude<ChatHarnessId, 'cuck-code'>;
/** The harnesses registered through server/features/chat-harnesses/registry.ts (Claude Code keeps its own wiring). */
export type RegisteredChatHarnessId = Exclude<ChatHarnessId, 'cuck-code' | 'claude-code'>;
export const REGISTERED_CHAT_HARNESS_IDS = ['opencode', 'codex'] as const satisfies readonly RegisteredChatHarnessId[];

export const isChatHarnessId = (value: unknown): value is ChatHarnessId =>
  typeof value === 'string' && (CHAT_HARNESS_IDS as readonly string[]).includes(value);

/** How a harness signs in (a harness may take several: Claude Code takes a subscription or an Anthropic key). */
export type ChatHarnessSignInMethod =
  | { readonly kind: 'none' }
  | { readonly kind: 'api-key'; readonly vendors: readonly ModelVendor[] }
  | { readonly kind: 'terminal'; readonly accountKind: AiAccountKind; readonly vendor: ModelVendor };

export type ChatHarnessSignInKind = ChatHarnessSignInMethod['kind'];

/** One of the person's accounts a harness can run as, and whether it is ready. */
export interface ChatHarnessAccount {
  readonly id: Id;
  readonly label: string;
  readonly vendor: ModelVendor;
  /** How this account signs the harness in: its key (`api-key`) or the harness's own terminal sign-in. */
  readonly signIn: 'api-key' | 'terminal';
  /**
   * `ready`: a key account that may be used (or a local server that needs none); `signed-in` / `not-signed-in`: a
   * terminal account, by the harness's own answer on this machine; `unknown`: the harness could not say;
   * `unavailable`: revoked, over budget or held (`detail` says which).
   */
  readonly state: 'ready' | 'signed-in' | 'not-signed-in' | 'unknown' | 'unavailable';
  readonly detail: string | null;
}

/** Why a harness cannot answer a chat now (the menus say it, never hide the harness). */
export type ChatHarnessUnavailableReason =
  /** Its program is not on this machine. */
  | 'not-installed'
  /** None of the person's accounts can run it (OpenCode needs an API-key or local account). */
  | 'no-account'
  /** It has accounts, none signed in. */
  | 'not-signed-in'
  /** This build has no server side for it yet (Codex until its lane lands). */
  | 'not-built'
  /** A module it needs is off on this server. */
  | 'off';

export type ChatHarnessAvailability =
  | { readonly state: 'available' }
  | { readonly state: 'unavailable'; readonly reason: ChatHarnessUnavailableReason; readonly detail: string };

/** A model a harness offers in the per-chat model menu (what its turn's `modelId` names). */
export interface ChatHarnessModel {
  readonly id: string;
  /** Its name, as data. */
  readonly name: string;
  /** One line on it (the account it runs on, what an alias means today), as data. */
  readonly note?: string;
}

/** What a chat converted into the harness takes with it (the Convert harness dialog lists these). */
export type ChatHarnessCarry =
  /** A summary of the turns it has not seen, the newest verbatim (the per-session "Carry the conversation" switch). */
  | 'conversation'
  /** The project's memory, its documents and the notes recalled for each message. */
  | 'memory'
  /** The files attached to a message. */
  | 'files'
  /** This app's own tools (memory, the project, the machines…), lent to its run. */
  | 'tools'
  /** Its own conversation, resumed when the chat comes back to it on the same account. */
  | 'resume';

export interface ChatHarnessInstall {
  readonly installed: boolean;
  /** `2.3.0`, or null when it is not installed or did not say. */
  readonly version: string | null;
}

export interface ChatHarness {
  readonly id: ChatHarnessId;
  /** Its product name, as data ("OpenCode"). */
  readonly name: string;
  /** One line on what it is and what it bills, as data. */
  readonly description: string;
  readonly signIn: readonly ChatHarnessSignInMethod[];
  /** Its program on this machine; null for this app's own agent. */
  readonly install: ChatHarnessInstall | null;
  /** The person's accounts it can run as (empty for this app's agent, which bills the pools). */
  readonly accounts: readonly ChatHarnessAccount[];
  readonly availability: ChatHarnessAvailability;
  /**
   * What its model menu offers. Empty for this app's agent (the menu reads the catalogue and Auto) and for a harness
   * whose own default is all it takes.
   */
  readonly models: readonly ChatHarnessModel[];
  readonly carries: readonly ChatHarnessCarry[];
}

export interface ChatHarnessList {
  /** Every harness of CHAT_HARNESS_IDS, in that order. */
  readonly harnesses: readonly ChatHarness[];
}

/**
 * Whether one of the person's accounts is signed in to a terminal harness on THIS server's machine
 * (`getChatHarnessSignIn`), asked of the harness's own CLI under that account's own folder; never read from it.
 * `api-key`: the account has nothing to sign in. `signInCommand`: what the person can run in a terminal on that
 * machine instead (null for a key). `configFolder`: the account's own folder there (null for a key).
 */
export interface ChatHarnessSignInState {
  readonly harness: ExternalChatHarnessId;
  readonly accountId: Id;
  readonly state: 'signed-in' | 'not-signed-in' | 'not-installed' | 'unknown' | 'api-key';
  readonly version: string | null;
  readonly signInCommand: string | null;
  readonly configFolder: string | null;
}

/** The sign-in terminal's request, its proxied progress and the code typed into it: Claude Code's shapes, for all. */
export type OpenChatHarnessSignInTerminalRequest = OpenClaudeSignInTerminalRequest;
export type ChatHarnessSignInProgress = ClaudeSignInProgress;
export type SendChatHarnessSignInCodeRequest = SendClaudeSignInCodeRequest;

// ── importing from another coding app ─────────────────────────────────────────────────────────────────────────────

/**
 * The coding apps a project can be imported from (each a `HarnessImportProvider` on the server). Claude Code has its
 * own transfer (./claude-transfer.ts: a bundle its machine exports), which this does not replace.
 */
export const HARNESS_IMPORT_SOURCE_IDS = ['opencode', 'codex'] as const;
export type HarnessImportSourceId = (typeof HARNESS_IMPORT_SOURCE_IDS)[number];

/** One chat of a project in the app's own storage, as the import dialog lists it for picking. */
export interface HarnessImportChat {
  /** The app's own id for it: what `{ kind: 'harness', chats }` names. */
  readonly id: string;
  /** Its title (or the person's first words), as data; '' when it has none. */
  readonly title: string;
  readonly updatedAt: IsoTimestamp | null;
}

/** One project the app keeps on this machine, as it lists it. */
export interface HarnessImportProject {
  /** The app's own id for it: what `{ kind: 'harness', project }` names. */
  readonly key: string;
  /** Its name (the folder's, or what the app calls it), as data. */
  readonly name: string;
  /** Its folder on this machine (shown; the import reads it in place, never writes it). */
  readonly path: string;
  /** Its chats in the app's own storage. */
  readonly chats: number;
  /** The newest of them (at most 100), for picking single chats; absent when the app cannot list them one by one. */
  readonly chatList?: readonly HarnessImportChat[];
  /**
   * True for the app's folderless chats (OpenCode's "global" project): no folder to import, only chats, which come in
   * as projectless chats (`importHarnessChats`).
   */
  readonly folderless?: boolean;
  /** Its instruction files (AGENTS.md, CLAUDE.md, the app's `instructions`), by repo-relative path. */
  readonly instructionFiles: readonly string[];
  /** Its config files (`opencode.json`, `.opencode/…`), by repo-relative path. */
  readonly configFiles: readonly string[];
  readonly updatedAt: IsoTimestamp | null;
  /** False when the folder is gone or not readable here (`reason` says why): listed, not importable. */
  readonly importable: boolean;
  readonly reason: string | null;
}

export interface HarnessImportSource {
  readonly id: HarnessImportSourceId;
  /** The app's name, as data. */
  readonly name: string;
  /** Where it keeps its state on this machine (shown), or null when it is not here. */
  readonly storage: string | null;
  readonly availability: ChatHarnessAvailability;
  /** Newest first. Empty when it is unavailable. */
  readonly projects: readonly HarnessImportProject[];
}

export interface HarnessImportSourceList {
  /** Every registered source (and every id of HARNESS_IMPORT_SOURCE_IDS with none, as `not-built`). */
  readonly sources: readonly HarnessImportSource[];
}

/**
 * Brings a harness's folderless chats in as projectless chats (`importHarnessChats`; OpenCode's "global" project has
 * no folder, so no project is made): each chat becomes one chat of the person's own, with its words as turns.
 */
export interface ImportHarnessChatsRequest {
  readonly harness: HarnessImportSourceId;
  /** A `folderless` `HarnessImportProject.key`. */
  readonly project: string;
  /** Only these (`HarnessImportChat.id`); absent: the newest 100. */
  readonly chats?: readonly string[];
}

export interface ImportedHarnessChat {
  /** The app's own id for the chat. */
  readonly chatId: string;
  /** The projectless chat it became (open it at /code?chat=<id>), or null when it was left (`reason`). */
  readonly sessionId: Id | null;
  readonly title: string;
  readonly messages: number;
  /** `already`: brought in before; `empty`: it holds no words. */
  readonly reason: 'already' | 'empty' | null;
}

export interface ImportHarnessChatsResult {
  readonly chats: readonly ImportedHarnessChat[];
}

/**
 * What a harness import brought besides the files (`CodeImportItem.harness`): its chats as the project's read-only
 * history, its instruction files as rules, its config as a document, all indexed like a Claude Code transfer. The
 * transfer it made is `transferId` (`continueFromClaude` continues from it, on any harness).
 */
export interface CodeImportHarnessResult {
  readonly source: HarnessImportSourceId;
  readonly project: string;
  readonly state: 'waiting' | 'done' | 'failed';
  readonly transferId: Id | null;
  readonly chats: number;
  readonly messages: number;
  readonly instructionFiles: number;
  readonly configFiles: number;
  readonly error: string | null;
}

export const chatHarnessesApi = defineApi({
  endpoints: {
    listChatHarnesses: endpoint.get('/v1/chat-harnesses').returns<ChatHarnessList>(),
    getChatHarnessSignIn: endpoint
      .get('/v1/chat-harnesses/:harnessId/sign-ins/:accountId')
      .returns<ChatHarnessSignInState>(),
    openChatHarnessSignInTerminal: endpoint
      .post('/v1/chat-harnesses/:harnessId/sign-ins/:accountId/terminals')
      .body<OpenChatHarnessSignInTerminalRequest>()
      .returns<CodeTerminal>(),
    getChatHarnessSignInProgress: endpoint
      .get('/v1/chat-harnesses/:harnessId/sign-ins/:accountId/terminals/:terminalId')
      .returns<ChatHarnessSignInProgress>(),
    sendChatHarnessSignInCode: endpoint
      .post('/v1/chat-harnesses/:harnessId/sign-ins/:accountId/terminals/:terminalId/code')
      .body<SendChatHarnessSignInCodeRequest>()
      .returns<ChatHarnessSignInProgress>(),
    closeChatHarnessSignInTerminal: endpoint
      .delete('/v1/chat-harnesses/:harnessId/sign-ins/:accountId/terminals/:terminalId')
      .returns<CodeTerminal>(),
    listHarnessImportSources: endpoint.get('/v1/code/harness-import-sources').returns<HarnessImportSourceList>(),
    importHarnessChats: endpoint
      .post('/v1/code/harness-import-chats')
      .body<ImportHarnessChatsRequest>()
      .returns<ImportHarnessChatsResult>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** Every harness, its sign-in, accounts, models and whether it can answer a chat now. */
    listChatHarnesses: (options?: RequestOptions) => request('listChatHarnesses', {}, options),
    /** Whether one of the person's accounts is signed in to a terminal harness on this machine. */
    getChatHarnessSignIn: (harnessId: ExternalChatHarnessId, accountId: Id, options?: RequestOptions) =>
      request('getChatHarnessSignIn', { path: { harnessId, accountId } }, options),
    /** A terminal on this machine that runs only the harness's own sign-in (or sign-out) in the account's folder. */
    openChatHarnessSignInTerminal: (
      harnessId: ExternalChatHarnessId,
      accountId: Id,
      body: OpenChatHarnessSignInTerminalRequest,
      options?: RequestOptions,
    ) => request('openChatHarnessSignInTerminal', { path: { harnessId, accountId }, body }, options),
    /** What the sign-in terminal shows, read on the server: its stage, its link, its last lines. */
    getChatHarnessSignInProgress: (
      harnessId: ExternalChatHarnessId,
      accountId: Id,
      terminalId: Id,
      options?: RequestOptions,
    ) => request('getChatHarnessSignInProgress', { path: { harnessId, accountId, terminalId } }, options),
    /** Types the code the sign-in page showed into the harness's terminal; never logged or kept. */
    sendChatHarnessSignInCode: (
      harnessId: ExternalChatHarnessId,
      accountId: Id,
      terminalId: Id,
      body: SendChatHarnessSignInCodeRequest,
      options?: RequestOptions,
    ) => request('sendChatHarnessSignInCode', { path: { harnessId, accountId, terminalId }, body }, options),
    /** Ends the sign-in terminal. */
    closeChatHarnessSignInTerminal: (
      harnessId: ExternalChatHarnessId,
      accountId: Id,
      terminalId: Id,
      options?: RequestOptions,
    ) => request('closeChatHarnessSignInTerminal', { path: { harnessId, accountId, terminalId } }, options),
    /** The coding apps a project can be imported from, each with the projects it keeps on this machine. */
    listHarnessImportSources: (options?: RequestOptions) => request('listHarnessImportSources', {}, options),
    /** A folderless project's chats (OpenCode's global ones) as projectless chats of the person's own. */
    importHarnessChats: (body: ImportHarnessChatsRequest, options?: RequestOptions) =>
      request('importHarnessChats', { body }, options),
    // @gen:client
  }),
});
