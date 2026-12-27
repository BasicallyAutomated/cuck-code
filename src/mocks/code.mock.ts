/**
 * Stub data for the coding workspace (src/api/contract/code.ts): the seeded project, the variants per endpoint, the
 * errors the mock raises, the sample diagnostics and language-server answers. ALL code mock data lives here and in
 * ./code/ (the sample project and the agent's script). The live workspace (src/api/worker/mock/code-workspace.ts)
 * serves the sample project from an in-memory tool host; the `populated` variants below are static snapshots of the
 * same project (what `?mock=…:populated` validation and the schema tests see).
 */
import type {
  ListCodeSessionClaudeConversationsResult,
  AccountPickHarness,
  CancelCodeSessionTimerResult,
  CodeSessionTimer,
  CodeSessionClaudeAccount,
  CodeSessionPlatformAccounts,
  CodeUltrareview,
  GetCodeSessionAccountPicksResult,
  GetCodeSessionClaudeAccountsResult,
  GetCodeUltrareviewResult,
  ListCodeChatStripResult,
  ListCodeSessionTimersResult,
  MarkCodeSessionSeenResult,
  MessageCalls,
  SetMessageFeedbackResult,
  StartCodeUltrareviewResult,
} from '../api/contract/index.ts';
import { NO_MESSAGE_CALLS, SAMPLE_MESSAGE_CALLS } from './message-calls.mock.ts';
import { workingPolicySection } from '@cuckcode/agent-runtime/policy';
import { brand } from '#brand';
import type {
  ApiError,
  CodeDiagnostic,
  CodeBackupSettings,
  CodeFile,
  CodeProject,
  CodeProjectBackup,
  CodeProjectOwner,
  CodeSession,
  CodeTerminal,
  CodeTestRun,
  CodeTreeListing,
  CodeProjectDeleted,
  FileEditPart,
  ReviewHunkPart,
  CodeSessionPeerFolderList,
  CodeSessionRunsOn,
  CodeProjectDeletion,
  GetCodeSessionClaudeCodeResult,
  GitCommit,
  GitStatusOutput,
  ListCodeShelfResult,
  ListPinnedCodeSessionsResult,
  ListProjectlessChatsResult,
  Message,
  PermissionRequestPart,
  ProjectSecret,
  ProjectSecretList,
  CodeStartingContext,
  RestoreCodeCheckpointResult,
  CompactCodeSessionResult,
  RewindCodeSessionResult,
  SubagentList,
  SubagentNode,
  SyncClaudeCodeSessionsResult,
} from '../api/contract/index.ts';
import { CLAUDE_CODE_MODELS } from '../api/contract/index.ts';
import { etagOf } from '../../packages/tool-host/src/lib/sha256.ts';
import { splitLines } from '../../packages/tool-host/src/lib/text.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { NO_EGRESS, SAMPLE_EGRESS } from './code-egress.mock.ts';
import { NO_DATA_TRAIL, SAMPLE_DATA_TRAIL } from './code-data-trail.mock.ts';
import {
  LANGUAGE_BY_EXTENSION,
  SAMPLE_FILES,
  SAMPLE_PROJECT_NAME,
  SAMPLE_TEST_COMMAND,
} from './code/sample-project.ts';
import { apiError } from './errors.ts';
import { PERSONAL_ORGANIZATION, SHARED_ORGANIZATION } from './organizations.mock.ts';
import { MOCK_PERSON } from './person.mock.ts';
import { wholePage } from './paginate.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const iso = (ms: number): string => new Date(ms).toISOString();
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const LOADING = { delayMs: 1_500 } as const;

export const SAMPLE_PROJECT_ID = 'proj-tiny-math';
export const SAMPLE_SESSION_ID = 'code-session-welcome';
/** The in-memory sandbox's root (absolute virtual path). */
export const CODE_SANDBOX_ROOT = '/sandbox';
export const CODE_GIT_AUTHOR = 'Sample Author <author@example.com>';
export const CODE_INITIAL_COMMIT = 'Initial commit';
/** Agent-turn pacing (before `latencyScale`): a tool call, and a text chunk. */
export const CODE_TIMING = { toolMs: 220, chunkMs: 40, testRunMs: 900 } as const;

/** The person's hidden chats container (projectless chats): its id and name, and how a projectless chat's id starts. */
export const CHATS_CONTAINER = { id: 'code-chats-container', name: 'Chats', chatIdPrefix: 'code-chat-' } as const;

export const SAMPLE_PROJECT: CodeProject = {
  id: SAMPLE_PROJECT_ID,
  scope: 'org',
  name: SAMPLE_PROJECT_NAME,
  description: 'Small arithmetic and formatting helpers (sample project).',
  permissionMode: 'ask',
  settings: {
    testCommand: SAMPLE_TEST_COMMAND,
    allowCommands: ['git status:*'],
    denyCommands: [],
    protectedPaths: ['.env*'],
    runGitHooks: false,
    testPolicy: 'speed-first',
    network: 'registries',
    networkAllow: ['api.example.com'],
    networkBlock: [],
    networkAssets: true,
    relatedProjects: [],
    defaultWorkerModel: null,
    frontierCap: 3,
    laneSeedFiles: ['.env*'],
    chatLanes: false,
    licences: {},
  },
  branch: 'main',
  createdAt: iso(MOCK_EPOCH_MS - 3 * DAY_MS),
  updatedAt: iso(MOCK_EPOCH_MS - DAY_MS),
  lastOpenedAt: iso(MOCK_EPOCH_MS - DAY_MS),
};

/**
 * Who the mock's own projects belong to (CodeProject.owner, accounts phase 3c), as its list answers it: a personal
 * project the sample person; an organisation project their personal organisation (the device acts in it: the
 * sample project, like every project from before accounts); a server-wide one nobody.
 */
/** Two of a chat's timers: one repeating, one once. */
const MOCK_TIMERS: readonly CodeSessionTimer[] = [
  {
    id: 'timer-mock-1',
    label: 'Check the temperature',
    message: 'Read the temperature sensor and log it.',
    everyMinutes: 5,
    times: null,
    fired: 3,
    nextAt: '2026-12-11T05:00:00.000Z',
    state: 'running',
    createdAt: '2026-12-11T04:45:00.000Z',
  },
  {
    id: 'timer-mock-2',
    label: 'Check on the Qwen worker',
    message: 'Check on worker Recovery settings and review its diff.',
    everyMinutes: null,
    times: null,
    fired: 0,
    nextAt: '2026-12-11T05:15:00.000Z',
    state: 'running',
    createdAt: '2026-12-11T04:45:00.000Z',
  },
];

export function mockOwnerOf(project: Pick<CodeProject, 'scope'>): CodeProjectOwner | null {
  switch (project.scope) {
    case 'personal':
      return { id: MOCK_PERSON.id, name: MOCK_PERSON.displayName };
    case 'org':
      return { id: PERSONAL_ORGANIZATION.id, name: PERSONAL_ORGANIZATION.name };
    case 'server':
      return null;
  }
}

/** The project as the list answers it: with its owner. */
export const withMockOwner = (project: CodeProject): CodeProject =>
  project.owner === undefined ? { ...project, owner: mockOwnerOf(project) } : project;

const otherProject = (
  id: string,
  scope: CodeProject['scope'],
  owner: CodeProjectOwner | null,
  name: string,
  description: string,
  daysAgo: number,
): CodeProject => ({
  ...SAMPLE_PROJECT,
  id,
  scope,
  owner,
  name,
  description,
  createdAt: iso(MOCK_EPOCH_MS - (daysAgo + 20) * DAY_MS),
  updatedAt: iso(MOCK_EPOCH_MS - daysAgo * DAY_MS),
  lastOpenedAt: null,
});

/**
 * Everyone else's projects: what an admin's "Everyone's projects" (`listCodeProjects` with `scope=all`) adds to the
 * sample person's own. Never in their own list; an admin opens any of them by link.
 */
export const OTHER_PEOPLES_PROJECTS: readonly CodeProject[] = [
  otherProject(
    'proj-grace-compiler',
    'personal',
    { id: 'user-grace', name: 'Grace Hopper' },
    'Compiler notes',
    'A scratch space for the parser rewrite.',
    2,
  ),
  otherProject(
    'proj-northwind-store',
    'org',
    { id: SHARED_ORGANIZATION.id, name: SHARED_ORGANIZATION.name },
    'Northwind storefront',
    'The shop’s web front and its checkout.',
    4,
  ),
  otherProject('proj-server-runbooks', 'server', null, 'Runbooks', 'How this machine is kept running.', 9),
];

/** A new project's defaults (what `createCodeProject` fills in). */
export const NEW_PROJECT_DEFAULTS = {
  description: '',
  branch: 'main',
  settings: {
    testCommand: null,
    allowCommands: [],
    denyCommands: [],
    protectedPaths: ['.env*'],
    runGitHooks: false,
    testPolicy: 'speed-first',
    network: 'off',
    networkAllow: [],
    networkBlock: [],
    networkAssets: true,
    relatedProjects: [],
    defaultWorkerModel: null,
    frontierCap: 3,
    laneSeedFiles: ['.env*'],
    chatLanes: false,
    licences: {},
  },
} as const;

export const SAMPLE_SESSION: CodeSession = {
  id: SAMPLE_SESSION_ID,
  projectId: SAMPLE_PROJECT_ID,
  title: 'Getting started',
  permissionMode: 'ask',
  toolHost: 'server',
  toolsets: ['files', 'commands', 'git', 'tests'],
  status: 'idle',
  rules: { edits: false, commands: [], tools: [] },
  messageCount: 1,
  createdAt: iso(MOCK_EPOCH_MS - DAY_MS),
  updatedAt: iso(MOCK_EPOCH_MS - DAY_MS),
};

/** A projectless chat (no project: the hidden chats container, no toolsets). */
export const SAMPLE_CHAT: CodeSession = {
  ...SAMPLE_SESSION,
  id: 'code-chat-welcome',
  projectId: 'code-chats-container',
  title: 'Trip ideas',
  toolsets: [],
  messageCount: 0,
  projectless: true,
};

/**
 * The chat strip as a populated page shows it (the workspace answers from its own sessions; this is the fixture the
 * schema tests and `?mock=listCodeChatStrip:populated` scenarios read): one running, one waiting, one with news.
 */
export const SAMPLE_CHAT_STRIP: ListCodeChatStripResult = {
  chats: [
    {
      sessionId: 'code-session-strip-running',
      projectId: SAMPLE_PROJECT_ID,
      projectName: SAMPLE_PROJECT_NAME,
      projectless: false,
      title: 'Fix the failing test',
      status: 'running',
      activityAt: iso(MOCK_EPOCH_MS - HOUR_MS),
      unseen: false,
    },
    {
      sessionId: 'code-session-strip-waiting',
      projectId: SAMPLE_PROJECT_ID,
      projectName: SAMPLE_PROJECT_NAME,
      projectless: false,
      title: 'Install the dependencies',
      status: 'waiting',
      activityAt: iso(MOCK_EPOCH_MS - 2 * HOUR_MS),
      unseen: false,
    },
    {
      sessionId: SAMPLE_CHAT.id,
      projectId: SAMPLE_CHAT.projectId,
      projectName: null,
      projectless: true,
      title: SAMPLE_CHAT.title,
      status: 'idle',
      activityAt: iso(MOCK_EPOCH_MS - 3 * HOUR_MS),
      unseen: true,
    },
    {
      sessionId: SAMPLE_SESSION_ID,
      projectId: SAMPLE_PROJECT_ID,
      projectName: SAMPLE_PROJECT_NAME,
      projectless: false,
      title: SAMPLE_SESSION.title,
      status: 'idle',
      activityAt: SAMPLE_SESSION.updatedAt,
      unseen: false,
    },
  ],
  total: 4,
  nextCursor: null,
};

/** Who wrote a session's messages (the signed-in user, the agent). */
export const CODE_AUTHOR_IDS = { user: 'me', assistant: 'assistant' } as const;

/** A new session's title when the request names none. */
export const NEW_SESSION_TITLE = 'New session';

/** The sample session's welcome reply (also what `getCodeSessionMessage` answers when nothing else does). */
export const SAMPLE_REPLY_MESSAGE: Message = {
  id: 'code-msg-welcome',
  conversationId: SAMPLE_SESSION_ID,
  role: 'assistant',
  content:
    'Hi! I can read, change and test this project. Try **"fix the failing test"**, "add a multiply function", "explain src/format.ts", "install the dependencies" or "support hours in formatDuration".',
  status: 'complete',
  position: 1,
  createdAt: iso(MOCK_EPOCH_MS - DAY_MS),
  author: { kind: 'assistant', id: CODE_AUTHOR_IDS.assistant },
};

export const SAMPLE_SESSION_MESSAGES: readonly Message[] = [SAMPLE_REPLY_MESSAGE];

export function languageOf(path: string): string | null {
  const extension = path.slice(path.lastIndexOf('.') + 1);
  return LANGUAGE_BY_EXTENSION[extension] ?? null;
}

function sampleFile(path: string): CodeFile {
  const content = SAMPLE_FILES[path] ?? '';
  const bytes = new TextEncoder().encode(content);
  const lines = splitLines(content).length;
  return {
    path,
    content,
    etag: etagOf(bytes),
    size: bytes.length,
    binary: false,
    encoding: 'utf-8',
    lineEnding: 'lf',
    totalLines: lines,
    startLine: lines === 0 ? 0 : 1,
    endLine: lines,
    truncated: false,
    language: languageOf(path),
  };
}

const ROOT_LISTING: CodeTreeListing = {
  path: '.',
  entries: [
    { name: 'src', path: 'src', kind: 'dir', size: 0, git: null, outsideRoot: false },
    ...['.gitignore', 'README.md', 'package.json', 'tsconfig.json'].map((name) => ({
      name,
      path: name,
      kind: 'file' as const,
      size: new TextEncoder().encode(SAMPLE_FILES[name] ?? '').length,
      git: null,
      outsideRoot: false,
    })),
  ],
  truncated: false,
};

const CLEAN_STATUS: GitStatusOutput = {
  branch: 'main',
  head: '0000000000000000000000000000000000000000',
  upstream: null,
  ahead: 0,
  behind: 0,
  files: [],
  clean: true,
};

const INITIAL_COMMIT: GitCommit = {
  sha: '0000000000000000000000000000000000000000',
  shortSha: '0000000',
  subject: CODE_INITIAL_COMMIT,
  body: '',
  author: CODE_GIT_AUTHOR,
  date: iso(MOCK_EPOCH_MS - 3 * DAY_MS),
};

const TERMINAL: CodeTerminal = {
  id: 'term-1',
  projectId: SAMPLE_PROJECT_ID,
  shell: 'sh',
  cols: 80,
  rows: 24,
  status: 'open',
  exitCode: null,
  createdAt: iso(MOCK_EPOCH_MS),
};

const TEST_RUN: CodeTestRun = {
  id: 'run-1',
  projectId: SAMPLE_PROJECT_ID,
  command: SAMPLE_TEST_COMMAND,
  status: 'failed',
  summary: { total: 4, passed: 3, failed: 1, skipped: 0, durationMs: 5 },
  suites: [
    {
      name: 'src/math.test.ts',
      file: 'src/math.test.ts',
      cases: [
        {
          name: 'adds two numbers',
          fullName: 'add › adds two numbers',
          status: 'failed',
          durationMs: 2,
          file: 'src/math.test.ts',
          failure: {
            message: 'expected -1 to be 5 // Object.is equality',
            expected: '5',
            actual: '-1',
            location: { path: 'src/math.test.ts', line: 6 },
          },
        },
        {
          name: 'subtracts the second number',
          fullName: 'subtract › subtracts the second number',
          status: 'passed',
          durationMs: 1,
          file: 'src/math.test.ts',
        },
        {
          name: 'keeps a value inside the range',
          fullName: 'clamp › keeps a value inside the range',
          status: 'passed',
          durationMs: 1,
          file: 'src/math.test.ts',
        },
      ],
    },
    {
      name: 'src/format.test.ts',
      file: 'src/format.test.ts',
      cases: [
        {
          name: 'formats minutes and seconds',
          fullName: 'formatDuration › formats minutes and seconds',
          status: 'passed',
          durationMs: 1,
          file: 'src/format.test.ts',
        },
      ],
    },
  ],
  startedAt: iso(MOCK_EPOCH_MS),
  finishedAt: iso(MOCK_EPOCH_MS + 900),
};

/** Diagnostics the mock language server reports while a file contains `whenIncludes`. */
export const SAMPLE_DIAGNOSTIC_RULES: readonly (Omit<CodeDiagnostic, 'path'> & {
  readonly path: string;
  readonly whenIncludes: string;
})[] = [
  {
    path: 'src/math.ts',
    whenIncludes: 'export function add(a: number, b: number): number {\n  return a - b;',
    range: { start: { line: 2, character: 9 }, end: { line: 2, character: 14 } },
    severity: 'warning',
    message: '`add` returns a difference; did you mean `a + b`?',
    source: 'mock-lint',
    code: 'suspicious-operator',
  },
];

/** How the mock language server finds a definition: the line that declares the symbol. */
export const SAMPLE_DEFINITION_PREFIX = (symbol: string): string => `export function ${symbol}(`;

/** Hover documentation for the sample's exported symbols (markdown). */
export const SAMPLE_SYMBOL_DOCS: Readonly<Record<string, string>> = {
  add: '```ts\nfunction add(a: number, b: number): number\n```\nAdds two numbers.',
  subtract: '```ts\nfunction subtract(a: number, b: number): number\n```\nSubtracts `b` from `a`.',
  clamp:
    '```ts\nfunction clamp(value: number, min: number, max: number): number\n```\nKeeps `value` within `[min, max]`.',
  multiply: '```ts\nfunction multiply(a: number, b: number): number\n```\nMultiplies two numbers.',
  formatDuration: '```ts\nfunction formatDuration(ms: number): string\n```\nFormats milliseconds as `m:ss`.',
};

const PERMISSION_PART: PermissionRequestPart = {
  type: 'permission_request',
  id: 'perm-1',
  action: 'execute',
  tool: 'test.run',
  target: SAMPLE_TEST_COMMAND,
  cwd: '.',
  sessionRule: 'pnpm test:*',
  options: ['allow_once', 'allow_session', 'deny'],
  status: 'allowed',
  decision: 'allow_once',
};

const EDIT_PART: FileEditPart = {
  type: 'file_edit',
  id: 'edit-1',
  path: 'src/math.ts',
  action: 'modify',
  baseHash: sampleFile('src/math.ts').etag,
  hunks: [
    {
      index: 0,
      oldStart: 1,
      oldLines: 4,
      newStart: 1,
      newLines: 4,
      lines: [
        ' /** Small arithmetic helpers. */',
        ' export function add(a: number, b: number): number {',
        '-  return a - b;',
        '+  return a + b;',
        ' }',
      ],
      decision: 'accepted',
    },
  ],
  status: 'applied',
  summary: 'Make add add instead of subtract',
  resultHash: null,
};

/** A hunk of EDIT_PART reviewed on its own card (`reviewCodeHunk`). */
const REVIEW_HUNK_PART: ReviewHunkPart = {
  type: 'review_hunk',
  id: 'edit-1.hunk-0',
  path: EDIT_PART.path,
  hunk: { oldStart: 1, oldLines: 4, newStart: 1, newLines: 4, lines: EDIT_PART.hunks[0]?.lines ?? [] },
  by: 'person',
  verdict: 'approved',
  comment: null,
};

const RESTORE_RESULT: RestoreCodeCheckpointResult = {
  checkpoint: {
    type: 'checkpoint',
    id: 'cp-part-1',
    checkpointId: 'cp-1',
    label: 'Before fixing add',
    files: ['src/math.ts'],
    createdAt: iso(MOCK_EPOCH_MS),
    restoredAt: iso(MOCK_EPOCH_MS + 60_000),
  },
  restored: ['src/math.ts'],
  deleted: [],
};

/** The working policy every session starts with (A4g.14), from its one source, shown with its text. */
const SAMPLE_POLICY = workingPolicySection('speed-first');

/** What a session's next turn starts with (A2.31): the working policy, the sample's instructions, the family, the tools. */
export const SAMPLE_STARTING_CONTEXT: CodeStartingContext = {
  items: [
    {
      kind: 'instructions',
      label: SAMPLE_POLICY.label,
      tokens: Math.ceil(SAMPLE_POLICY.text.length / 4),
      chars: SAMPLE_POLICY.text.length,
      in: 'system',
      text: SAMPLE_POLICY.text,
    },
    { kind: 'instructions', label: 'AGENTS.md', tokens: 412, chars: 1648, in: 'system' },
    { kind: 'family', label: 'Model family: claude', tokens: 96, chars: 384, in: 'system' },
    { kind: 'summary', label: 'Earlier turns, summarised', tokens: 180, chars: 720, in: 'messages' },
    { kind: 'tools', label: '14 tools', tokens: 2210, chars: 8840, in: 'tools' },
  ],
  totalTokens: 2898 + Math.ceil(SAMPLE_POLICY.text.length / 4),
  family: 'claude',
};

const REWIND_RESULT: RewindCodeSessionResult = {
  restored: ['src/math.ts'],
  deleted: [],
  droppedMessageIds: ['code-msg-welcome'],
  restore: 'conversation_and_files',
  continues: 'exact',
};

const COMPACT_RESULT: CompactCodeSessionResult = {
  compacted: true,
  tokensBefore: 48_200,
  tokensAfter: 6_900,
  summarisedTurns: 12,
};

/** A crew card as `listCodeSubagents` lists it (the static snapshot; the live crew is ./code/crew.ts). */
const SAMPLE_SUBAGENT: SubagentNode = {
  subagentId: 'code-subagent-survey',
  sessionId: 'code-subagent-survey',
  parentId: null,
  role: 'explorer',
  title: 'Survey',
  mode: 'ask',
  modelId: 'mock-standard',
  modelReason: 'standard: contained change in 2 files',
  status: 'working',
  doingNow: 'run_tests pnpm test server',
  progress: null,
  queuePosition: null,
  machineId: null,
  costUsd: 0.01,
  startedAt: iso(MOCK_EPOCH_MS),
  endedAt: null,
  supervisor: null,
  paused: false,
  checks: {
    preset: 'balanced',
    risk: 'low',
    checks: [
      { kind: 'reviewer', run: true, required: false, cause: 'switch_on', requiredBy: null },
      { kind: 'supervisor', run: false, required: false, cause: 'auto_low_risk', requiredBy: null },
    ],
    summary: 'balanced · low risk (small change ) · runs reviewer · skips supervisor',
  },
  worker: null,
};

const SAMPLE_CREW: SubagentList = {
  data: [
    SAMPLE_SUBAGENT,
    {
      ...SAMPLE_SUBAGENT,
      subagentId: 'code-subagent-map',
      sessionId: 'code-subagent-map',
      parentId: SAMPLE_SUBAGENT.subagentId,
      title: 'Map the server',
      modelId: 'mock-fast',
      modelReason: 'fast: explore',
      doingNow: 'run_tests vitest routes',
    },
  ],
  allowed: 6,
  workerSpend: null,
};

const err = (code: Parameters<typeof apiError>[0], message: string, id: string): ApiError =>
  apiError(code, message, `mock-req-code-${id}`, code === 'server' || code === 'unavailable');

/** Errors the code mock raises on its own. */
/** The mock chat's Claude Code conversations (`listCodeSessionClaudeConversations`): a fresh one, and the original. */
export const MOCK_CLAUDE_CONVERSATIONS = {
  fresh: 'mock-conversation-fresh',
  original: 'mock-conversation-original',
} as const;

export const codeErrors = {
  projectNotFound: err('not_found', 'Project not found.', 'project'),
  sessionNotFound: err('not_found', 'Session not found.', 'session'),
  subagentNotFound: err('not_found', 'That subagent is not in this session’s crew.', 'subagent'),
  terminalNotFound: err('not_found', 'Terminal not found.', 'terminal'),
  testRunNotFound: err('not_found', 'Test run not found.', 'test-run'),
  secretNotFound: err('not_found', 'Secret not found.', 'secret'),
  secretValueMissing: err('validation', 'A secret needs a value.', 'secret-value'),
  permissionNotPending: err('conflict', 'That permission request is not waiting for an answer.', 'permission'),
  editNotPending: err('conflict', 'That edit is not waiting for a decision.', 'edit'),
  hunkNotPending: err('conflict', 'That hunk is not waiting for a review.', 'hunk'),
  checkpointNotFound: err('not_found', 'Checkpoint not found.', 'checkpoint'),
  messageNotFound: err('not_found', 'Message not found.', 'message'),
  chatStripCursor: err('validation', 'Malformed cursor.', 'chat-strip-cursor'),
  toolCallNotPending: err('conflict', 'No tool call with that id is waiting for a result.', 'tool-call'),
  clientRestore: err('validation', 'A client-hosted session restores checkpoints on the client.', 'client-restore'),
  emptyContent: err('validation', 'Message content must not be blank.', 'content'),
  streamInProgress: err('conflict', 'The agent is already working in this session.', 'busy'),
  projectRunning: err('conflict', 'Stop the project’s running sessions first.', 'project-running'),
  sessionRunning: err('validation', 'This session is answering: stop it first.', 'session-running'),
  workingProjectOwn: err('validation', 'This chat is a project’s own: it works in its project.', 'working-project'),
  bypassRefused: err('forbidden', 'Bypass mode is not available on this server.', 'bypass'),
  disabled: err('unavailable', 'The coding workspace is turned off in this build.', 'disabled'),
  uploadMissing: err('validation', 'The upload is missing, unfinished, or not yours.', 'upload-missing'),
  entryExists: err('conflict', 'Something with that name is already there.', 'entry-exists'),
  badName: err('validation', 'That name is not allowed.', 'bad-name'),
  protectedEntry: err('forbidden', 'That path is protected in this project.', 'protected-entry'),
  claudePickRefused: err('validation', 'That Claude account cannot run this chat.', 'claude-pick'),
  /** A pick of an account that is not that platform's (`updateCodeSession { accountPick }`). */
  accountPickRefused: err(
    'validation',
    'That account cannot be picked for this platform in this chat.',
    'account-pick',
  ),
  /** Convert harness to one this build has no server side for (Codex until its lane lands). */
  /** A Claude Code reply whose account is out of usage: nothing ran in its place. */
  claudeOut: err('model_unavailable', 'The chat’s Claude account is out of usage.', 'claude-out'),
  /** A tool-host failure, by the API code it maps to (the message is the host's). */
  tool: (code: Parameters<typeof apiError>[0], message: string): ApiError => err(code, message, 'tool'),
} as const;

const query = <T>(populated: T, empty: T, id: string): MockVariants<T> => ({
  populated,
  empty,
  error: err('server', 'The code service failed.', `${id}-error`),
  loading: LOADING,
});

const mutation = <T>(success: T, id: string): MockMutationVariants<T> => ({
  success,
  error: err('server', 'The code service failed.', `${id}-error`),
});

/**
 * Deleting the sample project: what the confirm reads (its folder is inside the projects folder, so it goes) and, as
 * the `empty` variant, the same project with a session running (the delete is refused until it stops).
 */
export const SAMPLE_PROJECT_DELETION: CodeProjectDeletion = {
  projectId: SAMPLE_PROJECT.id,
  name: SAMPLE_PROJECT.name,
  canDelete: true,
  folder: `${CODE_SANDBOX_ROOT}/${SAMPLE_PROJECT.name}`,
  files: 'removed',
  sessions: 1,
  running: { titles: [], others: 0 },
  linkedToHub: false,
};

export const SAMPLE_PROJECT_DELETION_RUNNING: CodeProjectDeletion = {
  ...SAMPLE_PROJECT_DELETION,
  running: { titles: [SAMPLE_SESSION.title], others: 0 },
};

export const SAMPLE_PROJECT_DELETED: CodeProjectDeleted = {
  projectId: SAMPLE_PROJECT.id,
  sessions: 1,
  files: 'removed',
  hub: null,
  removed: {},
};

/** Who the mock names as a secret's last editor when the signed-in person saves one. */
export const SECRET_EDITOR_SELF = 'You';

/** Secrets by reference (A3.14): names and metadata only (the mock, like the server, never holds a value to show). */
export const SAMPLE_SECRETS: readonly ProjectSecret[] = [
  {
    name: 'DATABASE_URL',
    scope: 'project',
    description: 'The staging database.',
    source: 'manual',
    overridden: false,
    updatedAt: iso(MOCK_EPOCH_MS - 2 * DAY_MS),
    updatedBy: 'Dana Ortiz',
    lastUsedAt: iso(MOCK_EPOCH_MS - DAY_MS),
  },
  {
    name: 'NPM_TOKEN',
    scope: 'org',
    description: 'Installs the private packages.',
    source: 'manual',
    overridden: false,
    updatedAt: iso(MOCK_EPOCH_MS - 3 * DAY_MS),
    updatedBy: 'Dana Ortiz',
    lastUsedAt: null,
  },
];
const SECRET_LIST: ProjectSecretList = { items: SAMPLE_SECRETS, canManage: true };

/** A project backup (A4b.7) whose newest bundle restores to exactly what the project holds. */
export const SAMPLE_BACKUP: CodeProjectBackup = {
  projectId: SAMPLE_PROJECT_ID,
  state: 'ok',
  lastRunAt: iso(MOCK_EPOCH_MS - 6 * HOUR_MS),
  lastSuccessAt: iso(MOCK_EPOCH_MS - 6 * HOUR_MS),
  detail: null,
  bundles: [
    { id: '20260101T030000Z', createdAt: iso(MOCK_EPOCH_MS - 6 * HOUR_MS), sizeBytes: 48_213, refCount: 4 },
    { id: '20251231T030000Z', createdAt: iso(MOCK_EPOCH_MS - 30 * HOUR_MS), sizeBytes: 47_980, refCount: 4 },
  ],
  restoreCheck: { result: 'match', checkedAt: iso(MOCK_EPOCH_MS - 6 * HOUR_MS), detail: null },
};
const NO_BACKUP: CodeProjectBackup = {
  projectId: SAMPLE_PROJECT_ID,
  state: 'none',
  lastRunAt: null,
  lastSuccessAt: null,
  detail: null,
  bundles: [],
  restoreCheck: { result: 'not-run', checkedAt: null, detail: null },
};
export const SAMPLE_BACKUP_SETTINGS: CodeBackupSettings = {
  retentionDays: 30,
  lastRun: { at: iso(MOCK_EPOCH_MS - 6 * HOUR_MS), projects: 3, ok: 2, failed: 0, skipped: 1 },
};

/** A Claude Code session's Ultrareview: one running, and one done with two findings (the shape the page reads). */
export const SAMPLE_ULTRAREVIEW_RUNNING: CodeUltrareview = {
  id: 'ultrareview-0001',
  sessionId: SAMPLE_SESSION_ID,
  target: null,
  state: 'running',
  startedAt: iso(MOCK_EPOCH_MS - 4 * 60_000),
  endedAt: null,
  findings: null,
  findingsTotal: 0,
  raw: null,
  error: null,
  exitCode: null,
  stderrTail: null,
};
export const SAMPLE_ULTRAREVIEW_DONE: CodeUltrareview = {
  ...SAMPLE_ULTRAREVIEW_RUNNING,
  state: 'done',
  endedAt: iso(MOCK_EPOCH_MS - 60_000),
  exitCode: 0,
  findingsTotal: 2,
  findings: [
    {
      file: 'src/math.ts',
      line: 12,
      severity: 'high',
      title: 'divide() returns Infinity for a zero divisor',
      description: 'The guard compares with `===` against the string "0", so a numeric 0 passes through.',
    },
    {
      file: 'src/math.test.ts',
      line: null,
      severity: null,
      title: 'The rounding test asserts the old behaviour',
      description: null,
    },
  ],
};

/** A session moved to a paired instance's Claude Code (L.23), and one that runs here. */
const SAMPLE_RUNS_ON: CodeSessionRunsOn = {
  sessionId: SAMPLE_SESSION_ID,
  engine: { kind: 'agent' },
  peer: {
    instanceId: 'inst-bravo-0001',
    name: 'Bravo',
    engine: 'claude-code',
    folder: '/home/me/projects/site',
    state: 'ready',
    reason: null,
  },
  choices: [{ instanceId: 'inst-bravo-0001', name: 'Bravo' }],
  machine: null,
  machineChoices: [{ machineId: 'ssh-2b9e4c1a-7d3f-4e8a-9b6c-0f1e2d3c4b5a', name: 'nas', folder: '/volume1/projects' }],
  claudeCode: null,
  carryConversation: true,
};
const SAMPLE_PEER_FOLDERS: CodeSessionPeerFolderList = {
  sessionId: SAMPLE_SESSION_ID,
  instances: [
    {
      instanceId: 'inst-bravo-0001',
      name: 'Bravo',
      folders: ['/home/me/projects', '/home/me/projects/site'],
      reason: null,
    },
  ],
};
const NO_PEER_FOLDERS: CodeSessionPeerFolderList = { sessionId: SAMPLE_SESSION_ID, instances: [] };
/** The command people type (the brand's `app.cli.command`, else the slug of its name). */
const CLI_COMMAND =
  (brand.app as { readonly name: string; readonly cli?: { readonly command: string } }).cli?.command ??
  brand.app.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
/** The sample session's Claude Code side: it ran on Claude Code here as the sample account. */
const SAMPLE_CLAUDE_CODE: GetCodeSessionClaudeCodeResult = {
  sessionId: SAMPLE_SESSION_ID,
  projectId: SAMPLE_PROJECT_ID,
  engineSessionId: '5b0c2d7e-1f43-4a8e-9c61-2d7b8e3f0a14',
  account: { id: 'ai-account-claude-1', label: 'Precision Max' },
  startedIn: 'app',
  command: `${CLI_COMMAND} claude --resume ${SAMPLE_SESSION_ID}`,
  configFolder: '/home/me/.local/share/cuck/engine-accounts/acct/config',
  projectFolder: '/home/me/projects/tiny-math',
};
const NO_PEER_RUNS_ON: CodeSessionRunsOn = {
  sessionId: SAMPLE_SESSION_ID,
  engine: {
    kind: 'claude-code',
    account: { id: 'ai-account-claude-1', label: 'Precision Max' },
    models: CLAUDE_CODE_MODELS,
  },
  peer: null,
  choices: [],
  machine: null,
  machineChoices: [],
  claudeCode: {
    engineSessionId: SAMPLE_CLAUDE_CODE.engineSessionId,
    account: SAMPLE_CLAUDE_CODE.account,
    startedIn: 'app',
    command: SAMPLE_CLAUDE_CODE.command,
  },
  carryConversation: true,
};

/**
 * The Claude accounts a chat may run as (`getCodeSessionClaudeAccounts`; the mock workspace answers it per session):
 * three subscriptions, the project's first and out of usage, so a Claude Code reply in the mock ends "ran out" until
 * the chat is switched to another one.
 */
export const SAMPLE_CLAUDE_ACCOUNTS: readonly CodeSessionClaudeAccount[] = [
  {
    id: 'ai-account-claude-1',
    label: 'Precision Max',
    kind: 'claude-subscription',
    state: 'out',
    until: iso(MOCK_EPOCH_MS + 3 * 60 * 60_000),
  },
  { id: 'ai-account-claude-2', label: 'Studio Max', kind: 'claude-subscription', state: 'active', until: null },
  { id: 'ai-account-claude-3', label: 'Home Pro', kind: 'claude-subscription', state: 'active', until: null },
];
/** The sample chat's choice: it follows the project's account (the first). */
export const SAMPLE_CHAT_CLAUDE_ACCOUNTS: GetCodeSessionClaudeAccountsResult = {
  sessionId: SAMPLE_SESSION_ID,
  project: SAMPLE_CLAUDE_ACCOUNTS[0] ?? null,
  picked: null,
  accounts: SAMPLE_CLAUDE_ACCOUNTS,
};
const apiKey = (id: string, label: string): CodeSessionClaudeAccount => ({
  id,
  label,
  kind: 'api-key',
  state: 'active',
  until: null,
});

/**
 * The API accounts a chat may pick per platform (`getCodeSessionAccountPicks`; the mock workspace answers it per
 * session): two Anthropic and two Fireworks keys for this app's agent; OpenCode also runs on the local Qwen; Codex on its plan or an OpenAI key.
 */
export const SAMPLE_PICKABLE_ACCOUNTS: Readonly<
  Record<AccountPickHarness, readonly Omit<CodeSessionPlatformAccounts, 'picked'>[]>
> = {
  'cuck-code': [
    {
      vendor: 'anthropic',
      accounts: [apiKey('ai-account-ant-1', 'Anthropic work'), apiKey('ai-account-ant-2', 'Anthropic personal')],
    },
    {
      vendor: 'fireworks',
      accounts: [apiKey('ai-account-fw-1', 'Fireworks'), apiKey('ai-account-fw-2', 'Fireworks team')],
    },
  ],
  opencode: [
    { vendor: 'local', accounts: [apiKey('ai-account-local-qwen', 'Local Qwen')] },
    {
      vendor: 'fireworks',
      accounts: [apiKey('ai-account-fw-1', 'Fireworks'), apiKey('ai-account-fw-2', 'Fireworks team')],
    },
  ],
  // Codex speaks to OpenAI only: its ChatGPT plan and an OpenAI key, one platform.
  codex: [
    {
      vendor: 'openai-compatible',
      accounts: [
        {
          id: 'ai-account-gpt-plan',
          label: 'ChatGPT Plus',
          kind: 'chatgpt-subscription',
          state: 'active',
          until: null,
        },
        apiKey('ai-account-openai-1', 'OpenAI key'),
      ],
    },
  ],
};

/** What the mock's Claude Code reply says when the chat's account is out (the server's words, as data). */
export const claudeRanOutText = (account: CodeSessionClaudeAccount): string =>
  `Claude account ${account.label} ran out${account.until === null ? '' : ` (it resets ${account.until})`}. This project is set to stop and tell you: it waits until the account resets. Nothing ran on the API instead.`;

export function createCodeMocks() {
  const readme = sampleFile('README.md');
  const emptyFile: CodeFile = {
    ...readme,
    content: '',
    size: 0,
    totalLines: 0,
    startLine: 0,
    endLine: 0,
    etag: etagOf(new Uint8Array()),
  };
  return {
    listCodeProjects: query(wholePage([withMockOwner(SAMPLE_PROJECT)]), wholePage<CodeProject>([]), 'projects'),
    createCodeProject: mutation(SAMPLE_PROJECT, 'create-project'),
    getCodeProject: query(SAMPLE_PROJECT, SAMPLE_PROJECT, 'project'),
    updateCodeProject: mutation(SAMPLE_PROJECT, 'update-project'),
    listCodeTree: query(ROOT_LISTING, { path: '.', entries: [], truncated: false }, 'tree'),
    readCodeFile: query(readme, emptyFile, 'file'),
    // The populated answer is the sample project's own file, read by the mock workspace; this one is for the empty
    // variant and the type.
    readCodeFileBytes: query(new Blob([]), new Blob([]), 'file-bytes'),
    writeCodeFile: mutation({ path: readme.path, etag: readme.etag, size: readme.size, created: false }, 'write'),
    createCodeFolder: mutation({ path: 'docs' }, 'folder'),
    placeCodeUpload: mutation(
      { path: 'notes.txt', outcome: 'created', size: 42, etag: `sha256:${'0'.repeat(64)}` },
      'place-upload',
    ),
    searchCode: query(
      {
        matches: [
          { path: 'src/math.ts', line: 2, column: 17, text: 'export function add(a: number, b: number): number {' },
        ],
        filesSearched: 9,
        truncated: false,
      },
      { matches: [], filesSearched: 0, truncated: false },
      'search',
    ),
    getCodeGitStatus: query(CLEAN_STATUS, CLEAN_STATUS, 'git-status'),
    getCodeGitDiff: query({ files: [], truncated: false }, { files: [], truncated: false }, 'git-diff'),
    commitCode: mutation({ commit: INITIAL_COMMIT, branch: 'main' }, 'commit'),
    listCodeCommits: query(wholePage([INITIAL_COMMIT]), wholePage<GitCommit>([]), 'commits'),
    listCodeBranches: query(
      { current: 'main', branches: [{ name: 'main', current: true, head: INITIAL_COMMIT.sha }] },
      { current: null, branches: [] },
      'branches',
    ),
    createCodeBranch: mutation({ name: 'feature', head: INITIAL_COMMIT.sha, current: false }, 'create-branch'),
    switchCodeBranch: mutation({ name: 'main', head: INITIAL_COMMIT.sha, current: true }, 'switch-branch'),
    openCodeTerminal: mutation(TERMINAL, 'open-terminal'),
    closeCodeTerminal: mutation({ ...TERMINAL, status: 'exited' as const, exitCode: 0 }, 'close-terminal'),
    startCodeTestRun: mutation({ ...TEST_RUN, status: 'running' as const, finishedAt: null }, 'start-tests'),
    getCodeTestRun: query(TEST_RUN, TEST_RUN, 'test-run'),
    cancelCodeTestRun: mutation({ ...TEST_RUN, status: 'cancelled' as const }, 'cancel-tests'),
    getCodeDiagnostics: query(
      { diagnostics: SAMPLE_DIAGNOSTIC_RULES.map(({ whenIncludes: _rule, ...diagnostic }) => diagnostic) },
      { diagnostics: [] },
      'diagnostics',
    ),
    listCodeSessions: query(wholePage([SAMPLE_SESSION]), wholePage<CodeSession>([]), 'sessions'),
    startCodeSession: mutation(SAMPLE_SESSION, 'start-session'),
    getCodeSession: query(SAMPLE_SESSION, SAMPLE_SESSION, 'session'),
    updateCodeSession: mutation(SAMPLE_SESSION, 'update-session'),
    listCodeSessionMessages: query(wholePage(SAMPLE_SESSION_MESSAGES), wholePage<Message>([]), 'messages'),
    sendCodeMessage: {
      errorBeforeStart: err('unavailable', 'The agent is unavailable.', 'agent-unavailable'),
      errorMidStream: err('server', 'The agent failed mid-turn.', 'agent-failed'),
      loading: { firstTokenDelayMs: 8_000 },
    },
    cancelCodeMessage: mutation(null, 'cancel'),
    steerCodeMessage: mutation({ status: 'queued' as const, replyId: 'msg-reply-1' }, 'steer'),
    respondCodePermission: mutation(PERMISSION_PART, 'permission'),
    decideCodeEdit: mutation(EDIT_PART, 'edit'),
    reviewCodeHunk: mutation(REVIEW_HUNK_PART, 'review-hunk'),
    restoreCodeCheckpoint: mutation(RESTORE_RESULT, 'restore'),
    submitCodeToolResult: mutation(null, 'tool-result'),
    rewindCodeSession: mutation(REWIND_RESULT, 'rewind'),
    switchCodeMessageVersion: mutation({ continues: 'exact' as const }, 'switch-version'),
    compactCodeSession: mutation(COMPACT_RESULT, 'compact'),
    getCodeSessionContext: query(
      SAMPLE_STARTING_CONTEXT,
      { items: [], totalTokens: 0, family: 'claude' },
      'starting-context',
    ),
    listCodeFiles: query(
      { paths: Object.keys(SAMPLE_FILES).sort(), truncated: false },
      { paths: [], truncated: false },
      'files',
    ),
    listCodeProjectSecrets: query(SECRET_LIST, { items: [], canManage: true }, 'secrets'),
    listCodeProjectEgress: query(SAMPLE_EGRESS, NO_EGRESS, 'egress'),
    getCodeProjectDataTrail: query(SAMPLE_DATA_TRAIL, NO_DATA_TRAIL, 'data-trail'),
    updateCodeProjectBlocks: mutation(SAMPLE_DATA_TRAIL, 'project-blocks'),
    deleteCodeSession: {
      success: null,
      error: codeErrors.sessionRunning,
    } satisfies MockMutationVariants<null>,
    putCodeProjectSecret: mutation(SAMPLE_SECRETS[0], 'put-secret'),
    deleteCodeProjectSecret: mutation(null, 'delete-secret'),
    listOrgSecrets: query(
      { items: SAMPLE_SECRETS.filter((secret) => secret.scope === 'org'), canManage: true },
      { items: [], canManage: true },
      'org-secrets',
    ),
    putOrgSecret: mutation(SAMPLE_SECRETS[1], 'put-org-secret'),
    deleteOrgSecret: mutation(null, 'delete-org-secret'),
    getCodeProjectBackup: query(SAMPLE_BACKUP, NO_BACKUP, 'backup'),
    checkCodeProjectBackup: mutation(SAMPLE_BACKUP, 'backup-check'),
    getCodeBackupSettings: query(SAMPLE_BACKUP_SETTINGS, { retentionDays: 30, lastRun: null }, 'backup-settings'),
    updateCodeBackupSettings: mutation(SAMPLE_BACKUP_SETTINGS, 'backup-settings-update'),
    listCodeSubagents: query(SAMPLE_CREW, { data: [], allowed: null, workerSpend: null }, 'subagents'),
    actOnCodeSubagent: mutation({ ...SAMPLE_SUBAGENT, paused: true }, 'subagent'),
    getCodeSessionRunsOn: query(SAMPLE_RUNS_ON, NO_PEER_RUNS_ON, 'runs-on'),
    getCodeSessionPeerFolders: query(SAMPLE_PEER_FOLDERS, NO_PEER_FOLDERS, 'peer-folders'),
    setCodeSessionRunsOn: mutation(SAMPLE_RUNS_ON, 'set-runs-on'),
    getCodeProjectDeletion: query(SAMPLE_PROJECT_DELETION, SAMPLE_PROJECT_DELETION_RUNNING, 'project-deletion'),
    deleteCodeProject: {
      success: SAMPLE_PROJECT_DELETED,
      error: codeErrors.projectRunning,
    } satisfies MockMutationVariants<CodeProjectDeleted>,
    getCodeSessionClaudeCode: query(SAMPLE_CLAUDE_CODE, SAMPLE_CLAUDE_CODE, 'session-claude-code'),
    getClaudeCodeContext: query(
      {
        projectId: SAMPLE_PROJECT_ID,
        context:
          'Pinned: run the tests with `pnpm test` before saying a change works.\nMachine nas: a Synology, projects in /volume1/projects.',
      },
      { projectId: SAMPLE_PROJECT_ID, context: null },
      'claude-code-context',
    ),
    syncClaudeCodeSessions: {
      success: { sessions: [] },
      error: apiError('not_found', 'The project was not found.', 'mock-req-sync-claude-code-sessions', false),
    } satisfies MockMutationVariants<SyncClaudeCodeSessionsResult>,
    listCodeFolderLinks: query(
      {
        links: [{ projectId: SAMPLE_PROJECT_ID, folder: '/home/sam/dev/atlas', createdAt: '2026-11-21T09:00:00.000Z' }],
      },
      { links: [] },
      'folder-links',
    ),
    putCodeFolderLink: mutation(
      { projectId: SAMPLE_PROJECT_ID, folder: '/home/sam/dev/atlas', createdAt: '2026-11-21T09:00:00.000Z' },
      'put-folder-link',
    ),
    registerClaudeTranscript: mutation({ sessionId: null, areaId: null }, 'register-claude-transcript'),
    listProjectlessChats: query<ListProjectlessChatsResult>(
      { chats: [SAMPLE_CHAT] },
      { chats: [] },
      'projectless-chats',
    ),
    startProjectlessChat: mutation(SAMPLE_CHAT, 'start-projectless-chat'),
    moveProjectlessChat: mutation(
      { ...SAMPLE_SESSION, id: SAMPLE_CHAT.id, title: SAMPLE_CHAT.title },
      'move-projectless-chat',
    ),
    listPinnedCodeSessions: query<ListPinnedCodeSessionsResult>(
      {
        sessions: [
          { session: { ...SAMPLE_SESSION, pinnedAt: SAMPLE_SESSION.updatedAt }, projectName: SAMPLE_PROJECT_NAME },
        ],
      },
      { sessions: [] },
      'pinned-code-sessions',
    ),
    getCodeMessageCalls: query<MessageCalls>(SAMPLE_MESSAGE_CALLS, NO_MESSAGE_CALLS, 'message-calls'),
    startCodeUltrareview: {
      success: SAMPLE_ULTRAREVIEW_RUNNING,
      error: apiError(
        'validation',
        'Ultrareview runs on a Claude Code session: switch this session to Claude Code first.',
        'mock-req-start-code-ultrareview',
        false,
      ),
    } satisfies MockMutationVariants<StartCodeUltrareviewResult>,
    getCodeUltrareview: {
      populated: { sessionId: SAMPLE_SESSION_ID, review: SAMPLE_ULTRAREVIEW_DONE },
      empty: { sessionId: SAMPLE_SESSION_ID, review: null },
      error: apiError('unavailable', 'The review could not be read.', 'mock-req-get-code-ultrareview', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<GetCodeUltrareviewResult>,
    getCodeSessionMessage: {
      populated: SAMPLE_REPLY_MESSAGE,
      empty: SAMPLE_REPLY_MESSAGE,
      error: apiError('unavailable', 'The message could not be read.', 'mock-req-get-code-session-message', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<Message>,
    listCodeChatStrip: {
      populated: SAMPLE_CHAT_STRIP,
      empty: { chats: [], total: 0, nextCursor: null },
      error: apiError('unavailable', 'Your chats could not be read.', 'mock-req-list-code-chat-strip', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ListCodeChatStripResult>,
    markCodeSessionSeen: {
      success: { sessionId: SAMPLE_SESSION_ID, seenAt: iso(MOCK_EPOCH_MS) },
      error: apiError('not_found', 'Session not found.', 'mock-req-mark-code-session-seen', false),
    } satisfies MockMutationVariants<MarkCodeSessionSeenResult>,
    listCodeSessionClaudeConversations: query<ListCodeSessionClaudeConversationsResult>(
      { sessionId: SAMPLE_SESSION_ID, conversations: [] },
      { sessionId: SAMPLE_SESSION_ID, conversations: [] },
      'session-claude-conversations',
    ),
    continueCodeSessionClaudeConversation: {
      success: { sessionId: SAMPLE_SESSION_ID, conversations: [] },
      error: apiError('conflict', 'This chat is answering.', 'mock-req-continue-claude-conversation', false),
    } satisfies MockMutationVariants<ListCodeSessionClaudeConversationsResult>,
    getCodeSessionClaudeAccounts: query(
      SAMPLE_CHAT_CLAUDE_ACCOUNTS,
      { sessionId: SAMPLE_SESSION_ID, project: null, picked: null, accounts: [] },
      'session-claude-accounts',
    ),
    getCodeSessionAccountPicks: query<GetCodeSessionAccountPicksResult>(
      {
        sessionId: SAMPLE_SESSION_ID,
        harness: 'cuck-code',
        platforms: SAMPLE_PICKABLE_ACCOUNTS['cuck-code'].map((platform) => ({ ...platform, picked: null })),
      },
      { sessionId: SAMPLE_SESSION_ID, harness: 'cuck-code', platforms: [] },
      'session-account-picks',
    ),
    /** Bound to the rated reply and the request's value and reason. */
    setCodeMessageFeedback: mutation<SetMessageFeedbackResult>(
      { messageId: SAMPLE_REPLY_MESSAGE.id, value: 'up', reason: null },
      'set-code-message-feedback',
    ),
    listCodeShelf: query<ListCodeShelfResult>(
      {
        shelf: 'archived',
        entries: [
          {
            session: { ...SAMPLE_SESSION, status: 'closed', archivedAt: SAMPLE_SESSION.updatedAt },
            projectName: SAMPLE_PROJECT_NAME,
            purgeAt: null,
          },
        ],
      },
      { shelf: 'archived', entries: [] },
      'code-shelf',
    ),
    restoreCodeSession: mutation(SAMPLE_SESSION, 'restore-code-session'),
    purgeCodeSession: mutation({ purged: 1 }, 'purge-code-session'),
    emptyCodeTrash: mutation({ purged: 0 }, 'empty-code-trash'),
    clearCodeSession: mutation({ ...SAMPLE_SESSION, clearedAt: SAMPLE_SESSION.updatedAt }, 'clear-code-session'),
    listCodeSessionTimers: {
      populated: { timers: MOCK_TIMERS },
      empty: { timers: [] },
      error: apiError(
        'unavailable',
        'The timers are temporarily unavailable.',
        'mock-req-list-code-session-timers',
        true,
      ),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ListCodeSessionTimersResult>,
    cancelCodeSessionTimer: {
      success: { timers: MOCK_TIMERS.slice(1) },
      error: apiError('validation', 'That timer is not running.', 'mock-req-cancel-code-session-timer', false),
    } satisfies MockMutationVariants<CancelCodeSessionTimerResult>,
    // @gen:mock-variants
  };
}

export type CodeMocks = ReturnType<typeof createCodeMocks>;
