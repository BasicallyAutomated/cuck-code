/**
 * Stub data for "Transfer from Claude Code" (src/api/contract/claude-transfer.ts): ALL of its mock data, keyed by
 * endpoint id. The populated transfer is a made-up project picked up mid-plan: four memory notes, a nested rule, one
 * plan with its ledger (done, in progress, not started), one workflow run that was still running, two transcripts.
 * Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import { brand } from '#brand';
import { projectFolderOf } from '../lib/kebab.ts';
import type {
  ClaudeHandoffList,
  ClaudeHistory,
  ClaudeTransfer,
  ClaudeTransferList,
  ContinueFromClaudeResult,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const PROJECT_FOLDER = projectFolderOf(brand.app);

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

export const SAMPLE_CLAUDE_TRANSFER: ClaudeTransfer = {
  id: 'claude-transfer-1',
  projectId: SAMPLE_PROJECT_ID,
  status: 'done',
  source: { projectPath: '/work/acme-widgets', slug: '-work-acme-widgets', claudeDir: '~/.claude' },
  exportedAt: at(30),
  parts: {
    memory: true,
    instructions: true,
    userInstructions: false,
    plans: true,
    ledger: true,
    workflows: true,
    transcripts: true,
  },
  counts: {
    memoryFiles: 4,
    instructionFiles: 2,
    plans: 1,
    ledger: { done: 3, inProgress: 2, open: 3 },
    workflowRuns: 1,
    agents: 3,
    transcripts: 2,
    turns: 6,
  },
  secretScan: { filesScanned: 14, redactions: 2, byRule: { 'github-token': 2 } },
  truncated: [],
  applied: {
    memoryNotes: { created: 4, unchanged: 0, review: 0, refused: 0 },
    memoryDocuments: 5,
    rules: { written: 1, alreadyRead: 1 },
    userRule: 'skipped',
    planDocuments: 1,
    projectPlan: true,
    ledgerFile: `${PROJECT_FOLDER}/plans/claude-widget-rollout.ledger.md`,
    ledger: { done: 3, inProgress: 2, open: 3 },
    handoffs: 1,
    transcripts: { sessions: 2, turns: 6 },
    knowledge: { documents: 6, passages: 9, embedded: false, indexing: true },
  },
  warnings: [],
  error: null,
  createdAt: at(20),
  updatedAt: at(20),
};

export const SAMPLE_CLAUDE_HANDOFFS: ClaudeHandoffList = {
  handoffs: [
    {
      id: 'claude-handoff-1',
      transferId: SAMPLE_CLAUDE_TRANSFER.id,
      runId: 'wf_0a1b2c3d-001',
      sessionId: '22222222-2222-4222-8222-222222222222',
      name: 'widget-api',
      state: 'was_running',
      finished: [{ agentId: 'a-list', label: 'api:list', result: 'list and get routes added; tests green' }],
      wasRunning: [{ agentId: 'a-create', label: 'api:create' }],
      neverStarted: [{ label: 'api:docs' }],
    },
  ],
};

export const SAMPLE_CLAUDE_HISTORY: ClaudeHistory = {
  transcripts: [
    {
      sessionId: '22222222-2222-4222-8222-222222222222',
      startedAt: at(90),
      lastAt: at(87),
      totalTurns: 4,
      keptFrom: 0,
      turns: [
        { index: 0, role: 'user', at: at(90), text: 'Continue the rollout plan.', textTruncated: false, tools: [] },
        {
          index: 1,
          role: 'assistant',
          at: at(89),
          text: 'Launching the API workflow.',
          textTruncated: false,
          tools: ['Workflow'],
        },
        {
          index: 2,
          role: 'user',
          at: at(88),
          text: 'Use [secret:GITHUB_TOKEN] for the CI.',
          textTruncated: false,
          tools: [],
        },
        {
          index: 3,
          role: 'assistant',
          at: at(87),
          text: 'The list and get routes are done; create is still running.',
          textTruncated: false,
          tools: [],
        },
      ],
    },
  ],
};

export const SAMPLE_CONTINUE_FROM_CLAUDE: ContinueFromClaudeResult = {
  sessionId: 'session-claude-1',
  draftMessage:
    'Continue this project where Claude Code stopped. Nothing that was running in Claude Code is running here. Before you act, re-check the live state.',
  sections: [
    { label: 'Where Claude Code left off', tokens: 210 },
    { label: 'The plan’s ledger', tokens: 120 },
    { label: 'The plan', tokens: 90 },
    { label: 'Claude Code’s memory', tokens: 80 },
    { label: 'Rules from CLAUDE.md files', tokens: 30 },
    { label: 'Claude Code’s last turns', tokens: 70 },
  ],
};

export function createClaudeTransferMocks() {
  return {
    importClaudeTransfer: {
      success: SAMPLE_CLAUDE_TRANSFER,
      error: apiError(
        'validation',
        'That zip is not a Claude Code transfer bundle (it has no manifest.json).',
        'mock-req-claude-import',
        false,
      ),
    } satisfies MockMutationVariants<ClaudeTransfer>,
    listClaudeTransfers: {
      populated: { transfers: [SAMPLE_CLAUDE_TRANSFER] },
      empty: { transfers: [] },
      error: apiError('unavailable', 'Transfers are temporarily unavailable.', 'mock-req-claude-list', true),
      loading: { delayMs: 1_400 },
    } satisfies MockVariants<ClaudeTransferList>,
    getClaudeTransfer: {
      populated: SAMPLE_CLAUDE_TRANSFER,
      empty: { ...SAMPLE_CLAUDE_TRANSFER, status: 'queued', applied: null },
      error: apiError('not_found', 'The transfer does not exist.', 'mock-req-claude-get', false),
      loading: { delayMs: 1_400 },
    } satisfies MockVariants<ClaudeTransfer>,
    listClaudeHandoffs: {
      populated: SAMPLE_CLAUDE_HANDOFFS,
      empty: { handoffs: [] },
      error: apiError('not_found', 'The transfer does not exist.', 'mock-req-claude-handoffs', false),
      loading: { delayMs: 1_400 },
    } satisfies MockVariants<ClaudeHandoffList>,
    listClaudeHistory: {
      populated: SAMPLE_CLAUDE_HISTORY,
      empty: { transcripts: [] },
      error: apiError('not_found', 'The transfer does not exist.', 'mock-req-claude-history', false),
      loading: { delayMs: 1_400 },
    } satisfies MockVariants<ClaudeHistory>,
    continueFromClaude: {
      success: SAMPLE_CONTINUE_FROM_CLAUDE,
      error: apiError('forbidden', 'You can open this project but not change it.', 'mock-req-claude-continue', false),
    } satisfies MockMutationVariants<ContinueFromClaudeResult>,
    // @gen:mock-variants
  };
}
