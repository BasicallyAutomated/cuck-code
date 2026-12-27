/**
 * The server half of the chat harnesses' contract (src/api/contract/chat-harnesses.ts: read its header first). A harness
 * that is another program (OpenCode here, Codex from its lane) is ONE `ChatHarnessRuntime` registered below; its import
 * source, when it has one, ONE `HarnessImportProvider`. Everything that lists, switches to, signs in or imports from a
 * harness finds it here, so adding one touches no menu, route or dialog:
 *
 *   ./list.ts         `listChatHarnesses`: cuck-code and claude-code built in, then every registered runtime (an id with
 *                     none answers `not-built`)
 *   ./routes.ts       the generic sign-in endpoints: Claude Code's terminal (../accounts/claude-terminal.ts) or the
 *                     runtime's `signInTerminal`
 *   ../sessions/runs-on.ts   `setCodeSessionRunsOn({ harness })` keeps it on the session (`agent_sessions.harness`)
 *   ../sessions/service.ts   a turn of a session on a registered harness goes to its `startTurn`
 *   ../imports/sources.ts    `{ kind: 'harness' }` reads the project's folder from `folderOf`, then applies `bundleOf`
 *
 * Registering: `registerChatHarness(runtime)` / `registerHarnessImport(provider)` at module load, from the harness's own
 * module (./opencode/ registers OpenCode's from ./module.ts; the Codex lane adds its own the same way). A second
 * registration of the same id replaces the first (a test's stand-in).
 */
import type { AgentSession } from '@cuckcode/agent-runtime';
import type {
  ChatHarnessAccount,
  ChatHarnessAvailability,
  ChatHarnessCarry,
  ChatHarnessInstall,
  ChatHarnessModel,
  ChatHarnessSignInMethod,
  ChatHarnessSignInProgress,
  ChatHarnessSignInState,
  CodeEffort,
  CodeTerminal,
  HarnessImportProject,
  HarnessImportSourceId,
  OpenChatHarnessSignInTerminalRequest,
  RegisteredChatHarnessId,
  SendChatHarnessSignInCodeRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import type { AccountRow } from '../accounts/repo.ts';
import type { AccountsEnv, Actor } from '../accounts/service.ts';
import type { EngineTurnExtras } from '../sessions/claude-turn.ts';
import type { EngineRunToolsFor } from '../sessions/engine-run-tools.ts';
import type { SessionOwner } from '../sessions/store.ts';

/** What a harness says about itself for one person (the list's entry, less its fixed fields). */
export interface HarnessDescription {
  readonly install: ChatHarnessInstall | null;
  readonly accounts: readonly ChatHarnessAccount[];
  readonly models: readonly ChatHarnessModel[];
  readonly availability: ChatHarnessAvailability;
}

/** Who is asking, for a runtime's account reads (the person's row-level view of the accounts). */
export interface HarnessAsker {
  readonly services: AppServices;
  readonly env: AccountsEnv;
  readonly actor: Actor;
}

/** The account a session's turn runs as (checked: the person's own view of it), and whether it is billed. */
export interface HarnessTurnAccount {
  readonly accountId: string;
  readonly label: string;
  readonly billed: boolean;
}

/** Why a session's turn cannot run on the harness now: said as it is, never moved to another harness or the API. */
export interface HarnessRefusal {
  readonly refused: string;
}

/**
 * The API account per platform a chat picked for this harness (vendor → account id: ../sessions/account-picks.ts).
 * Empty: none, the harness's own default.
 */
export type HarnessAccountPicks = Readonly<Record<string, string>>;

/** One reply's turn on a registered harness (the same arguments a Claude Code turn gets, ../sessions/on-claude-code.ts). */
export interface HarnessTurnRequest {
  readonly services: AppServices;
  readonly principal: Principal;
  readonly session: AgentSession;
  readonly runKey: string;
  /** The person's words (with the turn notes before them). */
  readonly content: string;
  readonly choice: { readonly modelId?: string; readonly effort?: CodeEffort };
  readonly account: HarnessTurnAccount;
  readonly runTools: EngineRunToolsFor;
  readonly extras: EngineTurnExtras;
}

/** The terminal sign-in of a harness whose sign-in method is `terminal` (its CLI's own, in the account's folder). */
export interface HarnessSignInProvider {
  state(asker: HarnessAsker, accountId: string): Promise<ChatHarnessSignInState>;
  open(asker: HarnessAsker, accountId: string, body: OpenChatHarnessSignInTerminalRequest): Promise<CodeTerminal>;
  progress(asker: HarnessAsker, accountId: string, terminalId: string): Promise<ChatHarnessSignInProgress>;
  sendCode(
    asker: HarnessAsker,
    accountId: string,
    terminalId: string,
    body: SendChatHarnessSignInCodeRequest,
  ): Promise<ChatHarnessSignInProgress>;
  close(asker: HarnessAsker, accountId: string, terminalId: string): Promise<CodeTerminal>;
}

/**
 * What a started turn hands back. `steer`: the harness takes the person's mid-turn messages as they come (Codex's
 * `turn/steer`, as Claude Code's stdin): ../sessions/steers.ts attaches it to the running reply, and it answers false
 * when the turn no longer takes one (that message is carried to the next turn). Absent (OpenCode answers `{}`): every
 * message sent mid-turn is carried to the next turn.
 */
export interface HarnessTurnStarted {
  readonly steer?: (text: string) => Promise<boolean>;
}

export interface ChatHarnessRuntime {
  readonly id: RegisteredChatHarnessId;
  /** Its product name and one line on it (the list's `name` and `description`), as data. */
  readonly name: string;
  readonly description: string;
  readonly signIn: readonly ChatHarnessSignInMethod[];
  readonly carries: readonly ChatHarnessCarry[];
  /**
   * Its install, the person's accounts it can run as, its models and whether it can answer a chat now; with a chat's
   * `picks`, as that chat runs (a harness that takes picks: on the picked accounts only, and their models).
   */
  describe(asker: HarnessAsker, signal: AbortSignal, picks?: HarnessAccountPicks): Promise<HarnessDescription>;
  /**
   * The account this person's turn in `projectId` runs as for `modelId` (null: its own default), or why none can;
   * with the chat's `picks`, one of them.
   */
  accountFor(
    asker: HarnessAsker,
    owner: SessionOwner,
    projectId: string,
    modelId: string | null,
    picks?: HarnessAccountPicks,
  ): Promise<HarnessTurnAccount | HarnessRefusal>;
  /**
   * Present on a harness a chat may pick its accounts for, per platform (OpenCode): the person's accounts it can run
   * on, revoked ones left out (../sessions/account-picks.ts lists and checks a pick against them).
   */
  pickableAccounts?(asker: HarnessAsker): Promise<readonly AccountRow[]>;
  /**
   * Starts a reply's turn. Returns once the turn is registered (its events follow, as for any reply), with how it takes
   * mid-turn messages when it does (`HarnessTurnStarted`); a turn that cannot start is saved as failed with why.
   */
  startTurn(turn: HarnessTurnRequest): Promise<HarnessTurnStarted>;
  /** Present when one of its sign-in methods is `terminal`. */
  readonly signInTerminal?: HarnessSignInProvider;
}

export const isRefusal = (answer: HarnessTurnAccount | HarnessRefusal): answer is HarnessRefusal => 'refused' in answer;

/** One project's chats, instructions and config as a transfer bundle (format v1, ../claude-transfer/bundle.ts). */
export interface HarnessImportBundle {
  /** Bundle path → bytes, `manifest.json` included: checked by `parseBundleFiles` before anything is written. */
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly chats: number;
  readonly messages: number;
  readonly instructionFiles: number;
  readonly configFiles: number;
}

export interface HarnessImportProvider {
  readonly id: HarnessImportSourceId;
  /** The app's name, as data. */
  readonly name: string;
  /** What it keeps on this machine: where, whether it can be read, and its projects (newest first). */
  discover(services: AppServices): Promise<{
    readonly storage: string | null;
    readonly availability: ChatHarnessAvailability;
    readonly projects: readonly HarnessImportProject[];
  }>;
  /** The project's folder on this machine (read in place), or an ImportRefusal saying why not. */
  folderOf(services: AppServices, project: string): Promise<string>;
  /**
   * Its chats, instruction files and config as a bundle; `folder` is where its files were read from; `chats`: only
   * these of its chats (absent: the newest).
   */
  bundleOf(
    services: AppServices,
    project: string,
    folder: string,
    chats?: readonly string[],
  ): Promise<HarnessImportBundle>;
  /**
   * The words of a folderless project's chats (a `folderless` project of `discover`), for import as projectless
   * chats; `chats`: only these (absent: the newest). Absent when the app has no folderless chats.
   */
  folderlessChatsOf?(
    services: AppServices,
    project: string,
    chats?: readonly string[],
  ): Promise<readonly HarnessChatWords[]>;
}

/** One chat's words as a projectless import reads them (an app's turns, in order). */
export interface HarnessChatWords {
  readonly id: string;
  readonly title: string;
  readonly createdAt: number | null;
  readonly updatedAt: number | null;
  readonly turns: readonly {
    readonly role: 'user' | 'assistant';
    readonly at: number | null;
    readonly text: string;
    readonly tools: readonly string[];
  }[];
}

const runtimes = new Map<RegisteredChatHarnessId, ChatHarnessRuntime>();
const imports = new Map<HarnessImportSourceId, HarnessImportProvider>();

export function registerChatHarness(runtime: ChatHarnessRuntime): void {
  runtimes.set(runtime.id, runtime);
}

export function registerHarnessImport(provider: HarnessImportProvider): void {
  imports.set(provider.id, provider);
}

/** A test's clean slate (or a stand-in's removal). */
export function unregisterChatHarness(id: RegisteredChatHarnessId): void {
  runtimes.delete(id);
}

export function unregisterHarnessImport(id: HarnessImportSourceId): void {
  imports.delete(id);
}

export const chatHarnessRuntime = (id: RegisteredChatHarnessId): ChatHarnessRuntime | null => runtimes.get(id) ?? null;

export const harnessImportProvider = (id: HarnessImportSourceId): HarnessImportProvider | null =>
  imports.get(id) ?? null;
