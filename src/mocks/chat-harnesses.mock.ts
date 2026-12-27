/**
 * Stub data for the chat harnesses (src/api/contract/chat-harnesses.ts): ALL of its mock data, keyed by endpoint id.
 * The populated list is a machine with Claude Code signed in, OpenCode on a local Qwen and a Fireworks key, and Codex
 * on a ChatGPT plan (not signed in yet) and an OpenAI key; empty is a machine with neither program and no accounts (only this app's agent answers). The import
 * sources list OpenCode's projects on this machine. Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type {
  ChatHarness,
  ChatHarnessList,
  ChatHarnessModel,
  ChatHarnessSignInProgress,
  ChatHarnessSignInState,
  CodeTerminal,
  HarnessImportSourceList,
  ImportHarnessChatsResult,
} from '../api/contract/index.ts';
import { CLAUDE_CODE_MODELS } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (msAgo: number): string => new Date(MOCK_EPOCH_MS - msAgo).toISOString();

/** A sign-in for an account the harness does not list: the `not_found` the server answers. */
export const CHAT_HARNESS_ERRORS = {
  accountNotFound: apiError('not_found', 'No such account.', 'mock-req-chat-harness-account-not-found', false),
} as const;

export const SAMPLE_OPENCODE_ACCOUNT = { id: 'ai-account-local-qwen', label: 'Local Qwen' } as const;

/** OpenCode's models: the catalogue's models the person's OpenCode accounts serve, by OpenCode's own names. */
export const SAMPLE_OPENCODE_MODELS: readonly ChatHarnessModel[] = [
  { id: 'local/qwen3-coder-30b', name: 'Qwen3 Coder 30B', note: 'Local Qwen (your own server)' },
  { id: 'fireworks/kimi-k2-instruct', name: 'Kimi K2', note: 'Fireworks key' },
  { id: 'fireworks/glm-4p6', name: 'GLM 4.6', note: 'Fireworks key' },
];

const CUCK_CODE: ChatHarness = {
  id: 'cuck-code',
  name: '{appName}',
  description: '{appName}’s own agent: any model, Auto routing, billed to your API pools.',
  signIn: [{ kind: 'none' }],
  install: null,
  accounts: [],
  availability: { state: 'available' },
  models: [],
  carries: ['conversation', 'memory', 'files', 'tools'],
};

const CLAUDE_CODE: ChatHarness = {
  id: 'claude-code',
  name: 'Claude Code',
  description: 'The real Claude Code, on your Claude subscription or an Anthropic key.',
  signIn: [
    { kind: 'terminal', accountKind: 'claude-subscription', vendor: 'anthropic' },
    { kind: 'api-key', vendors: ['anthropic'] },
  ],
  install: { installed: true, version: '2.1.318' },
  accounts: [
    {
      id: 'ai-account-claude-1',
      label: 'Precision Max',
      vendor: 'anthropic',
      signIn: 'terminal',
      state: 'signed-in',
      detail: null,
    },
    {
      id: 'ai-account-claude-2',
      label: 'Home Pro',
      vendor: 'anthropic',
      signIn: 'terminal',
      state: 'not-signed-in',
      detail: null,
    },
  ],
  availability: { state: 'available' },
  models: CLAUDE_CODE_MODELS.map((model) => ({
    id: model.id,
    name: model.name,
    ...(model.note === undefined ? {} : { note: model.note }),
  })),
  carries: ['conversation', 'memory', 'files', 'tools', 'resume'],
};

const OPENCODE: ChatHarness = {
  id: 'opencode',
  name: 'OpenCode',
  description: 'OpenCode on your API keys or local models (never a subscription).',
  signIn: [{ kind: 'api-key', vendors: ['anthropic', 'openai-compatible', 'fireworks', 'local', 'ollama'] }],
  install: { installed: true, version: '2.3.0' },
  accounts: [
    {
      id: SAMPLE_OPENCODE_ACCOUNT.id,
      label: SAMPLE_OPENCODE_ACCOUNT.label,
      vendor: 'local',
      signIn: 'api-key',
      state: 'ready',
      detail: null,
    },
    { id: 'ai-account-fw-1', label: 'Fireworks', vendor: 'fireworks', signIn: 'api-key', state: 'ready', detail: null },
  ],
  availability: { state: 'available' },
  models: SAMPLE_OPENCODE_MODELS,
  carries: ['conversation', 'memory', 'files', 'resume'],
};

export const SAMPLE_CODEX_PLAN = { id: 'ai-account-chatgpt-1', label: 'ChatGPT Plus' } as const;

/** Codex's models, as Codex itself lists them (`model/list`), its default first. */
export const SAMPLE_CODEX_MODELS: readonly ChatHarnessModel[] = [
  { id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol', note: 'Codex’s default: fast, for coding and everyday work' },
  { id: 'gpt-6.2-astra', name: 'GPT-6.2-Astra', note: 'The most capable, for complex coding and professional work' },
  { id: 'gpt-6-luna', name: 'GPT-6-Luna', note: 'Fast and affordable, for easier tasks' },
];

const CODEX: ChatHarness = {
  id: 'codex',
  name: 'Codex',
  description: 'OpenAI’s Codex CLI on your ChatGPT plan (signed in through Codex) or an OpenAI key.',
  signIn: [
    { kind: 'terminal', accountKind: 'chatgpt-subscription', vendor: 'openai-compatible' },
    { kind: 'api-key', vendors: ['openai-compatible'] },
  ],
  install: { installed: true, version: '0.169.0' },
  accounts: [
    {
      id: SAMPLE_CODEX_PLAN.id,
      label: SAMPLE_CODEX_PLAN.label,
      vendor: 'openai-compatible',
      signIn: 'terminal',
      state: 'not-signed-in',
      detail: null,
    },
    {
      id: 'ai-account-openai-1',
      label: 'OpenAI',
      vendor: 'openai-compatible',
      signIn: 'api-key',
      state: 'ready',
      detail: null,
    },
  ],
  availability: { state: 'available' },
  models: SAMPLE_CODEX_MODELS,
  carries: ['conversation', 'memory', 'files', 'tools', 'resume'],
};

/** Codex's own sign-in as the card proxies it: OpenAI's link and the one-time code (nothing to paste back). */
export const CODEX_SIGN_IN_PROGRESS_FIELDS = {
  stage: 'waiting-for-code',
  url: 'https://auth.openai.com/codex/device',
  promptSeen: false,
  deviceCode: 'QZ7K-M2PRW',
  lines: [
    'Follow these steps to sign in with ChatGPT using device code authorization:',
    '1. Open this link in your browser and sign in to your account',
    '   https://auth.openai.com/codex/device',
    '2. Enter this one-time code (expires in 15 minutes)',
    '   QZ7K-M2PRW',
  ],
} as const satisfies Partial<ChatHarnessSignInProgress>;

export const SAMPLE_CHAT_HARNESSES: ChatHarnessList = { harnesses: [CUCK_CODE, CLAUDE_CODE, OPENCODE, CODEX] };

/** A machine with neither program and no accounts: only this app's agent answers. */
export const EMPTY_CHAT_HARNESSES: ChatHarnessList = {
  harnesses: [
    CUCK_CODE,
    {
      ...CLAUDE_CODE,
      install: { installed: false, version: null },
      accounts: [],
      availability: {
        state: 'unavailable',
        reason: 'not-installed',
        detail: 'Claude Code isn’t installed on this machine.',
      },
    },
    {
      ...OPENCODE,
      accounts: [],
      models: [],
      availability: {
        state: 'unavailable',
        reason: 'no-account',
        detail: 'OpenCode needs an API-key account; add one in Settings › My AI accounts.',
      },
    },
    {
      ...CODEX,
      install: { installed: false, version: null },
      accounts: [],
      models: [],
      availability: {
        state: 'unavailable',
        reason: 'not-installed',
        detail: 'Codex isn’t installed on this machine (the `codex` command was not found).',
      },
    },
  ],
};

const SIGN_IN_STATE: ChatHarnessSignInState = {
  harness: 'claude-code',
  accountId: 'ai-account-claude-1',
  state: 'signed-in',
  version: '2.1.318',
  signInCommand: 'CLAUDE_CONFIG_DIR=/home/me/.local/share/cuck/engine-accounts/acct/config claude auth login',
  configFolder: '/home/me/.local/share/cuck/engine-accounts/acct/config',
};

/** A sign-in terminal's project id: the harness and the account it signs in. */
export const signInTerminalProjectId = (harnessId: string, accountId: string): string =>
  `${harnessId}-sign-in.${accountId}`;

export const SAMPLE_HARNESS_SIGN_IN_TERMINAL: CodeTerminal = {
  id: 'harness-sign-in-term-1',
  projectId: 'claude-sign-in.ai-account-claude-2',
  shell: 'claude',
  cols: 100,
  rows: 24,
  status: 'open',
  exitCode: null,
  createdAt: at(10_000),
};

const SIGN_IN_PROGRESS: ChatHarnessSignInProgress = {
  terminalId: SAMPLE_HARNESS_SIGN_IN_TERMINAL.id,
  accountId: 'ai-account-claude-2',
  action: 'sign-in',
  stage: 'waiting-for-code',
  url: 'https://claude.ai/oauth/authorize?code=true&client_id=sample',
  promptSeen: true,
  lines: ['Browser didn’t open? Use the url below to sign in:', 'Paste code here if prompted >'],
  exited: false,
  exitCode: null,
};

export const SAMPLE_HARNESS_IMPORT_SOURCES: HarnessImportSourceList = {
  sources: [
    {
      id: 'opencode',
      name: 'OpenCode',
      storage: '~/.local/share/opencode',
      availability: { state: 'available' },
      projects: [
        {
          key: 'prj_7f3a9c2e1b',
          name: 'tiny-math',
          path: '/home/me/projects/tiny-math',
          chats: 14,
          chatList: [
            { id: 'ses_add_subtract', title: 'Add a subtract function', updatedAt: at(3_600_000) },
            { id: 'ses_pnpm', title: 'Set up a pnpm workspace', updatedAt: at(86_400_000) },
            { id: 'ses_untitled', title: '', updatedAt: at(86_400_000 * 2) },
          ],
          instructionFiles: ['AGENTS.md', 'packages/core/AGENTS.md'],
          configFiles: ['opencode.json'],
          updatedAt: at(3_600_000),
          importable: true,
          reason: null,
        },
        {
          key: 'prj_2b8d4e6f0a',
          name: 'site',
          path: '/home/me/projects/site',
          chats: 3,
          instructionFiles: ['AGENTS.md'],
          configFiles: [],
          updatedAt: at(86_400_000 * 3),
          importable: true,
          reason: null,
        },
        {
          key: 'prj_9e1c5a7d3f',
          name: 'old-scratch',
          path: '/home/me/scratch/old',
          chats: 2,
          instructionFiles: [],
          configFiles: [],
          updatedAt: at(86_400_000 * 40),
          importable: false,
          reason: 'Its folder is no longer on this machine.',
        },
      ],
    },
    {
      id: 'codex',
      name: 'Codex',
      storage: '~/.codex',
      availability: { state: 'available' },
      projects: [
        {
          key: '/home/me/projects/shop',
          name: 'shop',
          path: '/home/me/projects/shop',
          chats: 6,
          instructionFiles: ['AGENTS.md', 'AGENTS.override.md'],
          configFiles: ['config.toml'],
          updatedAt: at(7_200_000),
          importable: true,
          reason: null,
        },
      ],
    },
  ],
};

export const EMPTY_HARNESS_IMPORT_SOURCES: HarnessImportSourceList = {
  sources: SAMPLE_HARNESS_IMPORT_SOURCES.sources.map((source) =>
    source.id === 'opencode'
      ? {
          ...source,
          storage: null,
          availability: {
            state: 'unavailable',
            reason: 'not-installed',
            detail: 'OpenCode keeps no projects on this machine.',
          },
          projects: [],
        }
      : {
          ...source,
          storage: null,
          availability: {
            state: 'unavailable',
            reason: 'no-account',
            detail: 'Codex has kept no chats on this machine (no sessions in its folder).',
          },
          projects: [],
        },
  ),
};

export function createChatHarnessesMocks() {
  return {
    listChatHarnesses: {
      populated: SAMPLE_CHAT_HARNESSES,
      empty: EMPTY_CHAT_HARNESSES,
      error: apiError('unavailable', 'The harnesses could not be read.', 'mock-req-ch-list', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<ChatHarnessList>,
    getChatHarnessSignIn: {
      populated: SIGN_IN_STATE,
      empty: { ...SIGN_IN_STATE, state: 'not-signed-in' },
      error: apiError('unavailable', 'The sign-in state could not be read.', 'mock-req-ch-state', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<ChatHarnessSignInState>,
    openChatHarnessSignInTerminal: {
      success: SAMPLE_HARNESS_SIGN_IN_TERMINAL,
      error: apiError('unavailable', 'The sign-in terminal could not be opened.', 'mock-req-ch-open', true),
    } satisfies MockMutationVariants<CodeTerminal>,
    getChatHarnessSignInProgress: {
      populated: SIGN_IN_PROGRESS,
      empty: { ...SIGN_IN_PROGRESS, stage: 'starting', url: null, promptSeen: false, lines: [] },
      error: apiError('unavailable', 'The sign-in could not be read.', 'mock-req-ch-progress', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<ChatHarnessSignInProgress>,
    sendChatHarnessSignInCode: {
      success: { ...SIGN_IN_PROGRESS, stage: 'signed-in', exited: true, exitCode: 0 },
      error: apiError('validation', 'That code was not accepted.', 'mock-req-ch-code', false),
    } satisfies MockMutationVariants<ChatHarnessSignInProgress>,
    closeChatHarnessSignInTerminal: {
      success: { ...SAMPLE_HARNESS_SIGN_IN_TERMINAL, status: 'exited', exitCode: 0 },
      error: apiError('unavailable', 'The sign-in terminal could not be ended.', 'mock-req-ch-close', true),
    } satisfies MockMutationVariants<CodeTerminal>,
    listHarnessImportSources: {
      populated: SAMPLE_HARNESS_IMPORT_SOURCES,
      empty: EMPTY_HARNESS_IMPORT_SOURCES,
      error: apiError('unavailable', 'The coding apps on this machine could not be read.', 'mock-req-ch-src', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<HarnessImportSourceList>,
    importHarnessChats: {
      success: {
        chats: [
          {
            chatId: 'ses_global_1',
            sessionId: '00000000-0000-4000-8000-0000000000c1',
            title: 'Quick question about tar',
            messages: 4,
            reason: null,
          },
        ],
      },
      error: apiError('unavailable', 'The chats could not be brought in.', 'mock-req-ch-import-chats', true),
    } satisfies MockMutationVariants<ImportHarnessChatsResult>,
    // @gen:mock-variants
  };
}
