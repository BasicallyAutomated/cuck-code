/** Stub data for the AI cost ledger API: the rows and the per-account report, keyed by endpoint id. */
import type { AccountReport, LedgerPage, LedgerRow } from '../api/contract/index.ts';
import { LEDGER_EXPORT_MIME } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockVariants } from './types.ts';

const at = (msBefore: number): string => new Date(MOCK_EPOCH_MS - msBefore).toISOString();
const LOADING = { delayMs: 1_600 } as const;
const unavailable = (requestId: string) =>
  apiError('unavailable', 'The AI ledger is temporarily unavailable.', requestId, true);

/** The sample calls (the list, its filters and the CSV export read them). */
export const LEDGER_MOCK_ROWS: readonly LedgerRow[] = [
  {
    id: 'ledger-1',
    at: at(60_000),
    userId: 'user-mock-1',
    projectId: 'project-1',
    accountId: 'ai-account-1',
    accountLabel: 'Precision API key',
    modelId: 'anthropic/claude-sonnet-5-5',
    role: 'coder',
    tier: 'standard',
    feature: 'agent',
    outcome: 'ok',
    inputTokens: 12_400,
    outputTokens: 860,
    costUsd: 0.0501,
    costGap: null,
    poolLevel: 'project',
    poolPosition: 0,
    borrowed: false,
    hops: [
      {
        modelId: 'anthropic/claude-sonnet-5-5',
        accountId: 'ai-account-1',
        tier: 'standard',
        trigger: null,
        detail: null,
        at: at(60_000),
      },
    ],
    misbilled: false,
    sessionId: 'cc-session-web-1',
    taskId: null,
    contextKind: 'session',
    reportedBy: null,
    billed: true,
    system: 'coding-agent',
    cacheReadTokens: 8_000,
    cacheWriteTokens: 1_200,
  },
  {
    id: 'ledger-2',
    at: at(120_000),
    userId: 'user-mock-1',
    projectId: 'project-1',
    accountId: 'ai-account-2',
    accountLabel: 'Personal Fireworks',
    modelId: 'fireworks/kimi-k2',
    role: 'coder',
    tier: 'standard',
    feature: 'agent',
    outcome: 'ok',
    inputTokens: 9000,
    outputTokens: 400,
    costUsd: null,
    costGap: 'no price for fireworks/kimi-k2',
    poolLevel: 'person',
    poolPosition: 0,
    borrowed: false,
    hops: [],
    misbilled: true,
    sessionId: 'cc-session-web-1',
    taskId: null,
    contextKind: 'session',
    reportedBy: null,
    billed: true,
    system: 'coding-agent',
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  },
  {
    id: 'ledger-3',
    at: at(180_000),
    userId: 'user-mock-1',
    projectId: 'project-1',
    accountId: 'ai-account-1',
    accountLabel: 'Precision API key',
    modelId: 'anthropic/claude-haiku-5-5',
    role: 'reviewer',
    tier: 'fast',
    feature: 'reviewer',
    outcome: 'ok',
    inputTokens: 4_200,
    outputTokens: 310,
    costUsd: 0.0057,
    costGap: null,
    poolLevel: 'project',
    poolPosition: 0,
    borrowed: false,
    hops: [],
    misbilled: false,
    sessionId: 'cc-session-web-1',
    taskId: null,
    contextKind: 'reviewerCheck',
    reportedBy: null,
    billed: true,
    system: 'auto-reviewer',
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  },
];

const REPORT: AccountReport = {
  generatedAt: at(0),
  accounts: [
    {
      accountId: 'ai-account-1',
      label: 'Precision API key',
      requests: 2,
      costUsd: 0.0558,
      unpricedRequests: 0,
      borrowedRequests: 0,
      misbilledRequests: 0,
      byProject: [{ projectId: 'project-1', requests: 2, costUsd: 0.0558 }],
    },
    {
      accountId: 'ai-account-2',
      label: 'Personal Fireworks',
      requests: 1,
      costUsd: null,
      unpricedRequests: 1,
      borrowedRequests: 0,
      misbilledRequests: 1,
      byProject: [{ projectId: 'project-1', requests: 1, costUsd: null }],
    },
  ],
};

export function createLedgerMocks() {
  return {
    listAiLedger: {
      populated: { rows: LEDGER_MOCK_ROWS, nextCursor: null },
      empty: { rows: [], nextCursor: null },
      error: unavailable('mock-req-list-ai-ledger'),
      loading: LOADING,
    } satisfies MockVariants<LedgerPage>,
    getAiAccountReport: {
      populated: REPORT,
      empty: { accounts: [], generatedAt: at(0) },
      error: unavailable('mock-req-get-ai-account-report'),
      loading: LOADING,
    } satisfies MockVariants<AccountReport>,
    exportAiLedger: {
      // The file is written from the sample calls when served; the variants carry its type only.
      populated: { mimeType: LEDGER_EXPORT_MIME },
      empty: { mimeType: LEDGER_EXPORT_MIME },
      error: unavailable('mock-req-export-ai-ledger'),
      loading: LOADING,
    } satisfies MockVariants<{ readonly mimeType: typeof LEDGER_EXPORT_MIME }>,
    // @gen:mock-variants
  };
}
