/**
 * Which harness a sign-in card signs in (2026-11-29: the Claude terminal sign-in, generalized so another
 * harness's CLI, Codex's, reuses it with only its server side): its id, its name and whose sign-in page it opens, and
 * the endpoints the card calls. Claude Code keeps its own endpoints (`…ClaudeSignIn…`); every other harness goes
 * through the generic ones with its id (`…ChatHarnessSignIn…`, src/api/contract/chat-harnesses.ts), so a harness the
 * server registers needs nothing here.
 */
import type {
  ChatHarnessSignInProgress,
  CodeTerminal,
  ExternalChatHarnessId,
  Id,
  OpenChatHarnessSignInTerminalRequest,
  RequestOptions,
} from '../../../api/contract/index.ts';
import type { AiAccount } from '../../../api/contract/index.ts';
import type { ApiClient } from '../../../api/index.ts';
import { t } from '../../../copy/index.ts';

/** What a sign-in card reads of an account: its id, its label (data) and its kind. */
export type SignInAccount = Pick<AiAccount, 'id' | 'label' | 'kind'>;

/** The harness a card signs in, as the card names it (data: the server's names). */
export interface SignInHarness {
  readonly id: ExternalChatHarnessId;
  /** Its product name ("Claude Code", "Codex"). */
  readonly name: string;
  /** Whose sign-in page it opens ("Anthropic", "OpenAI"). */
  readonly provider: string;
}

/** Whose sign-in page each harness opens, by copy key (one that is not listed says its own name). */
const PROVIDERS = {
  'claude-code': 'aiAccounts.harnesses.providers.claude-code',
  codex: 'aiAccounts.harnesses.providers.codex',
} as const satisfies Partial<Record<ExternalChatHarnessId, `aiAccounts.harnesses.providers.${string}`>>;

const providerOf = (id: ExternalChatHarnessId, name: string): string =>
  id === 'claude-code' || id === 'codex' ? t(PROVIDERS[id]) : name;

export const signInHarnessOf = (id: ExternalChatHarnessId, name: string): SignInHarness => ({
  id,
  name,
  provider: providerOf(id, name),
});

/** Claude Code's sign-in (the cards' default: the Claude Code accounts section has always been theirs). */
export const claudeSignIn = (): SignInHarness => signInHarnessOf('claude-code', t('aiAccounts.harnesses.claudeCode'));

/** The copy parameters every harness-named sign-in text takes. */
export const harnessWords = (harness: SignInHarness) => ({ harness: harness.name, provider: harness.provider });

/** The sign-in state every card shows, whichever endpoint answered it. */
export interface SignInStateView {
  readonly accountId: Id;
  readonly state: 'signed-in' | 'not-signed-in' | 'not-installed' | 'unknown' | 'api-key';
  readonly version: string | null;
  readonly signInCommand: string | null;
  readonly configFolder: string | null;
}

export interface SignInApi {
  readonly harness: SignInHarness;
  state(accountId: Id, options?: RequestOptions): Promise<SignInStateView>;
  open(accountId: Id, body: OpenChatHarnessSignInTerminalRequest): Promise<CodeTerminal>;
  progress(accountId: Id, terminalId: Id, options?: RequestOptions): Promise<ChatHarnessSignInProgress>;
  sendCode(accountId: Id, terminalId: Id, code: string): Promise<ChatHarnessSignInProgress>;
  close(accountId: Id, terminalId: Id): Promise<CodeTerminal>;
}

type SignInClient = Pick<
  ApiClient,
  | 'getClaudeSignIn'
  | 'openClaudeSignInTerminal'
  | 'getClaudeSignInProgress'
  | 'sendClaudeSignInCode'
  | 'closeClaudeSignInTerminal'
  | 'getChatHarnessSignIn'
  | 'openChatHarnessSignInTerminal'
  | 'getChatHarnessSignInProgress'
  | 'sendChatHarnessSignInCode'
  | 'closeChatHarnessSignInTerminal'
>;

export function signInApiFor(api: SignInClient, harness: SignInHarness = claudeSignIn()): SignInApi {
  if (harness.id === 'claude-code')
    return {
      harness,
      state: async (accountId, options) => {
        const state = await api.getClaudeSignIn(accountId, options);
        return {
          accountId: state.accountId,
          state: state.state,
          version: state.claudeCodeVersion,
          signInCommand: state.signInCommand,
          configFolder: state.configFolder,
        };
      },
      open: (accountId, body) => api.openClaudeSignInTerminal(accountId, body),
      progress: (accountId, terminalId, options) => api.getClaudeSignInProgress(accountId, terminalId, options),
      sendCode: (accountId, terminalId, code) => api.sendClaudeSignInCode(accountId, terminalId, { code }),
      close: (accountId, terminalId) => api.closeClaudeSignInTerminal(accountId, terminalId),
    };
  const id = harness.id;
  return {
    harness,
    state: (accountId, options) => api.getChatHarnessSignIn(id, accountId, options),
    open: (accountId, body) => api.openChatHarnessSignInTerminal(id, accountId, body),
    progress: (accountId, terminalId, options) => api.getChatHarnessSignInProgress(id, accountId, terminalId, options),
    sendCode: (accountId, terminalId, code) => api.sendChatHarnessSignInCode(id, accountId, terminalId, { code }),
    close: (accountId, terminalId) => api.closeChatHarnessSignInTerminal(id, accountId, terminalId),
  };
}

/** The query key of an account's sign-in state, per harness (Claude Code's is the one its panel has always used). */
export const signInStateKeyFor = (harnessId: ExternalChatHarnessId, accountId: Id) =>
  harnessId === 'claude-code'
    ? (['ai-claude-sign-in', accountId] as const)
    : (['ai-harness-sign-in', harnessId, accountId] as const);

export const signInStateKey = (harness: SignInHarness, accountId: Id) => signInStateKeyFor(harness.id, accountId);
