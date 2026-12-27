/**
 * Stub data for the AI accounts API: ALL of its mock data lives here, keyed by endpoint id. Nothing here is a real
 * credential; the mock never holds a secret, only the hint a list shows (`…4f2a`), exactly as the contract promises.
 */
import type {
  AiAccount,
  AiAccountGone,
  AiAccountKeyCheck,
  AiAccountList,
  AiAccountUsage,
  AiBilledTo,
  AiPool,
  AiPoolLevel,
  AiPoolList,
  ClaudeAccountAssignment,
  ClaudeCodeInstall,
  ClaudeLaunchPlace,
  ClaudeDefaultAccount,
  ClaudeLaunchKey,
  ClaudeRolloverStatus,
  ClaudeSignInProgress,
  ClaudeSignInState,
  CodeTerminal,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (msBefore: number): string => new Date(MOCK_EPOCH_MS - msBefore).toISOString();
const LOADING = { delayMs: 1_600 } as const;
const unavailable = (requestId: string) =>
  apiError('unavailable', 'AI accounts are temporarily unavailable.', requestId, true);

/** An account id the mock does not hold: the same `not_found` the server answers (never "temporarily unavailable"). */
export const ACCOUNTS_ERRORS = {
  notFound: apiError('not_found', 'AI account not found.', 'mock-req-not-found-ai-account', false),
  projectNotFound: apiError('not_found', 'Project not found.', 'mock-req-not-found-claude-project', false),
} as const;

export const ACCOUNT_USER = 'user-mock-1';
/** A Claude sign-in terminal's project id is this prefix plus the account's id. */
export const CLAUDE_SIGN_IN_PROJECT_PREFIX = 'claude-sign-in.';
/** The model "Billed to" is worked out for when no model is named. */
export const BILLED_MODEL = 'anthropic/claude-sonnet-5-5';
/** Pool levels, most specific first (the order a pool is looked up in). */
export const POOL_ORDER = ['project', 'organization', 'person', 'server'] as const satisfies readonly AiPoolLevel[];

export const SEED_ACCOUNTS: readonly AiAccount[] = [
  {
    id: 'ai-account-1',
    label: 'Precision API key',
    kind: 'api-key',
    vendor: 'anthropic',
    scope: 'organization',
    ownerUserId: null,
    secretHint: '4f2a',
    baseUrl: null,
    serves: [],
    status: { kind: 'active' },
    budget: { limit: 200, currency: 'USD', window: 'month' },
    rules: [],
    createdAt: at(30 * 86_400_000),
  },
  {
    id: 'ai-account-2',
    label: 'Personal Fireworks',
    kind: 'api-key',
    vendor: 'fireworks',
    scope: 'person',
    ownerUserId: ACCOUNT_USER,
    secretHint: '91bc',
    baseUrl: null,
    serves: [],
    status: { kind: 'limited', until: at(-3_600_000), reason: 'rate-limit' },
    budget: null,
    rules: [],
    createdAt: at(10 * 86_400_000),
  },
  {
    // A Claude subscription (A4e.5): one person's, and nothing secret held (it signs in through Claude Code itself).
    id: 'ai-account-claude-1',
    label: 'Precision Max',
    kind: 'claude-subscription',
    vendor: 'anthropic',
    scope: 'person',
    ownerUserId: ACCOUNT_USER,
    secretHint: '',
    baseUrl: null,
    serves: [],
    status: { kind: 'active' },
    budget: null,
    rules: [],
    createdAt: at(5 * 86_400_000),
  },
];

export const SEED_POOLS: readonly AiPool[] = [
  { level: 'organization', ownerId: null, accountIds: ['ai-account-1'], borrowFrom: null },
  { level: 'person', ownerId: ACCOUNT_USER, accountIds: ['ai-account-2'], borrowFrom: null },
];

const USAGE: AiAccountUsage = {
  accountId: 'ai-account-1',
  windowFrom: at(10 * 86_400_000),
  windowTo: at(-20 * 86_400_000),
  requests: 128,
  spent: 41.37,
  currency: 'USD',
  unpricedRequests: 0,
  budget: { limit: 200, currency: 'USD', window: 'month' },
  lastLimit: { reason: 'rate-limit', at: at(2 * 86_400_000), until: at(2 * 86_400_000 - 60_000) },
  resetsAt: null,
  remaining: null,
};

const BILLED: AiBilledTo = {
  projectId: null,
  account: { id: 'ai-account-1', label: 'Precision API key', vendor: 'anthropic' },
  poolLevel: 'organization',
  poolPosition: 0,
  borrowed: false,
  state: 'billing',
  parkedUntil: null,
};

/** The sample project's Claude account (the code mock's SAMPLE_PROJECT_ID). */
export const CLAUDE_ASSIGNMENT: ClaudeAccountAssignment = {
  projectId: 'proj-tiny-math',
  account: { id: 'ai-account-claude-1', label: 'Precision Max', kind: 'claude-subscription' },
  source: 'project',
  useForSessions: true,
  whenOut: 'stop',
  sessions: 'claude-code',
};
/** Where `<command> claude` starts Claude Code for the sample project (the account's own folder, the project's). */
export const CLAUDE_LAUNCH: ClaudeLaunchPlace = {
  projectId: 'proj-tiny-math',
  account: { id: 'ai-account-claude-1', label: 'Precision Max', kind: 'claude-subscription' },
  configFolder: '/home/me/.local/share/cuck/engine-accounts/acct/config',
  projectFolder: '/home/me/projects/tiny-math',
};
/** Claude Code on the mock server's machine (the serve image's pinned binary). */
export const CLAUDE_CODE: ClaudeCodeInstall = {
  installed: true,
  version: '2.1.311',
  checkedAt: new Date(MOCK_EPOCH_MS).toISOString(),
};
/** A sign-in terminal on the mock server's machine (Claude Code's own `auth login`); the mock streams nothing. */
export const CLAUDE_SIGN_IN_TERMINAL: CodeTerminal = {
  id: '6e7f8a9b-0c1d-4e2f-8a3b-4c5d6e7f8a9b',
  projectId: 'claude-sign-in.ai-account-claude-1',
  shell: 'claude',
  cols: 100,
  rows: 30,
  status: 'open',
  exitCode: null,
  createdAt: new Date(MOCK_EPOCH_MS).toISOString(),
};
/**
 * What the mock server's sign-in terminal shows (2026-11-24, the sign-in proxy): the link Claude Code printed and
 * its prompt for the code. A sample link on an example host, never a real sign-in page.
 */
export const CLAUDE_SIGN_IN_PROGRESS: ClaudeSignInProgress = {
  terminalId: CLAUDE_SIGN_IN_TERMINAL.id,
  accountId: 'ai-account-claude-1',
  action: 'sign-in',
  stage: 'waiting-for-code',
  url: 'https://claude.example/oauth/authorize?code=true&client_id=mock&state=mock',
  promptSeen: true,
  lines: ['Browser didn’t open? Use the url below to sign in:', 'Paste code here if prompted >'],
  exited: false,
  exitCode: null,
};
/** The code the mock accepts; any other is refused as Claude Code would (`failed`). */
export const CLAUDE_SIGN_IN_MOCK_CODE = 'mock-code#mock-state';
/** The transcript lines the mock writes when a sign-in ends, or a sign-out. */
export const CLAUDE_SIGN_OUT_LINE = 'Successfully logged out.';
export const CLAUDE_SIGN_IN_OK_LINE = 'Login successful.';
export const CLAUDE_SIGN_IN_FAILED_LINE = 'OAuth error: Invalid code';
/** The app default Claude account: none set (a project with no account of its own is refused). */
export const CLAUDE_DEFAULT: ClaudeDefaultAccount = { account: null };
/** The sample subscription on the mock server's machine: Claude Code is there, the account not signed in yet. */
export const CLAUDE_SIGN_IN: ClaudeSignInState = {
  accountId: 'ai-account-claude-1',
  state: 'not-signed-in',
  claudeCodeVersion: '2.1.0',
  signInCommand: null,
  configFolder: null,
};
/** What `openClaudeKey` answers for an API-key assignment: a stand-in, never a real key (the mock holds none). */
export const CLAUDE_LAUNCH_KEY: ClaudeLaunchKey = {
  projectId: 'proj-tiny-math',
  accountId: 'ai-account-1',
  label: 'Personal Anthropic key',
  key: 'mock-stand-in-key',
};
const ROLLOVER: ClaudeRolloverStatus = { state: 'not_available', reason: 'terms' };

export function createAccountsMocks() {
  return {
    listAiAccounts: {
      populated: { accounts: SEED_ACCOUNTS },
      empty: { accounts: [] },
      error: unavailable('mock-req-list-ai-accounts'),
      loading: LOADING,
    } satisfies MockVariants<AiAccountList>,
    createAiAccount: {
      success: SEED_ACCOUNTS[0] as AiAccount,
      error: unavailable('mock-req-create-ai-account'),
    } satisfies MockMutationVariants<AiAccount>,
    updateAiAccount: {
      success: SEED_ACCOUNTS[0] as AiAccount,
      error: unavailable('mock-req-update-ai-account'),
    } satisfies MockMutationVariants<AiAccount>,
    deleteAiAccount: {
      success: { id: 'ai-account-1' },
      error: unavailable('mock-req-delete-ai-account'),
    } satisfies MockMutationVariants<AiAccountGone>,
    getAiAccountUsage: {
      populated: USAGE,
      empty: { ...USAGE, requests: 0, spent: null, lastLimit: null },
      error: unavailable('mock-req-get-ai-account-usage'),
      loading: LOADING,
    } satisfies MockVariants<AiAccountUsage>,
    checkAiAccountKey: {
      success: {
        account: SEED_ACCOUNTS[0] as AiAccount,
        check: { outcome: 'ok', status: 200, detail: 'HTTP 200', at: at(0) },
        cleared: false,
      },
      error: unavailable('mock-req-check-ai-account-key'),
    } satisfies MockMutationVariants<AiAccountKeyCheck>,
    listAiPools: {
      populated: { pools: SEED_POOLS },
      empty: { pools: [] },
      error: unavailable('mock-req-list-ai-pools'),
      loading: LOADING,
    } satisfies MockVariants<AiPoolList>,
    setAiPool: {
      success: SEED_POOLS[0] as AiPool,
      error: unavailable('mock-req-set-ai-pool'),
    } satisfies MockMutationVariants<AiPool>,
    getAiBilledTo: {
      populated: BILLED,
      empty: { ...BILLED, account: null, poolLevel: null, poolPosition: null, state: 'unassigned' },
      error: unavailable('mock-req-get-ai-billed-to'),
      loading: LOADING,
    } satisfies MockVariants<AiBilledTo>,
    getClaudeAccount: {
      populated: CLAUDE_ASSIGNMENT,
      empty: { ...CLAUDE_ASSIGNMENT, account: null, source: null, sessions: 'agent' },
      error: unavailable('mock-req-get-claude-account'),
      loading: LOADING,
    } satisfies MockVariants<ClaudeAccountAssignment>,
    setClaudeAccount: {
      success: CLAUDE_ASSIGNMENT,
      error: unavailable('mock-req-set-claude-account'),
    } satisfies MockMutationVariants<ClaudeAccountAssignment>,
    getClaudeRollover: {
      populated: ROLLOVER,
      empty: ROLLOVER,
      error: unavailable('mock-req-get-claude-rollover'),
      loading: LOADING,
    } satisfies MockVariants<ClaudeRolloverStatus>,
    getClaudeSignIn: {
      populated: CLAUDE_SIGN_IN,
      empty: { ...CLAUDE_SIGN_IN, state: 'signed-in' },
      error: unavailable('mock-req-get-claude-sign-in'),
      loading: LOADING,
    } satisfies MockVariants<ClaudeSignInState>,
    openClaudeKey: {
      success: CLAUDE_LAUNCH_KEY,
      error: apiError(
        'conflict',
        'A Claude subscription signs in through Claude Code itself; this server never holds its sign-in.',
        'mock-req-open-claude-key',
        false,
      ),
    } satisfies MockMutationVariants<ClaudeLaunchKey>,
    getClaudeDefault: {
      populated: { account: CLAUDE_ASSIGNMENT.account },
      empty: CLAUDE_DEFAULT,
      error: unavailable('mock-req-get-claude-default'),
      loading: LOADING,
    } satisfies MockVariants<ClaudeDefaultAccount>,
    setClaudeDefault: {
      success: { account: CLAUDE_ASSIGNMENT.account },
      error: apiError(
        'validation',
        'Only a Claude subscription or your own Anthropic key can be your default Claude account.',
        'mock-req-set-claude-default',
        false,
      ),
    } satisfies MockMutationVariants<ClaudeDefaultAccount>,
    setClaudeSessions: {
      success: CLAUDE_ASSIGNMENT,
      error: unavailable('mock-req-set-claude-sessions'),
    } satisfies MockMutationVariants<ClaudeAccountAssignment>,
    getClaudeCode: {
      populated: CLAUDE_CODE,
      empty: { ...CLAUDE_CODE, installed: false, version: null },
      error: unavailable('mock-req-get-claude-code'),
      loading: LOADING,
    } satisfies MockVariants<ClaudeCodeInstall>,
    getClaudeLaunch: {
      populated: CLAUDE_LAUNCH,
      empty: { projectId: CLAUDE_LAUNCH.projectId, account: null, configFolder: null, projectFolder: null },
      error: unavailable('mock-req-get-claude-launch'),
      loading: LOADING,
    } satisfies MockVariants<ClaudeLaunchPlace>,
    openClaudeSignInTerminal: {
      success: CLAUDE_SIGN_IN_TERMINAL,
      error: apiError(
        'unavailable',
        'Claude Code isn’t installed on this machine.',
        'mock-req-open-claude-sign-in-terminal',
        false,
      ),
    } satisfies MockMutationVariants<CodeTerminal>,
    closeClaudeSignInTerminal: {
      success: { ...CLAUDE_SIGN_IN_TERMINAL, status: 'exited', exitCode: 0 },
      error: apiError('not_found', 'The terminal was not found.', 'mock-req-close-claude-sign-in-terminal', false),
    } satisfies MockMutationVariants<CodeTerminal>,
    getClaudeSignInProgress: {
      populated: CLAUDE_SIGN_IN_PROGRESS,
      empty: { ...CLAUDE_SIGN_IN_PROGRESS, stage: 'starting', url: null, promptSeen: false, lines: [] },
      error: apiError('not_found', 'The terminal was not found.', 'mock-req-get-claude-sign-in-progress', false),
      loading: LOADING,
    } satisfies MockVariants<ClaudeSignInProgress>,
    sendClaudeSignInCode: {
      success: {
        ...CLAUDE_SIGN_IN_PROGRESS,
        stage: 'signed-in',
        lines: [CLAUDE_SIGN_IN_OK_LINE],
        exited: true,
        exitCode: 0,
      },
      error: apiError('conflict', 'Claude Code isn’t waiting for a code.', 'mock-req-send-claude-sign-in-code', false),
    } satisfies MockMutationVariants<ClaudeSignInProgress>,
    // @gen:mock-variants
  };
}
