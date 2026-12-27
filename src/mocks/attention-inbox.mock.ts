/**
 * Stub data for the attention inbox, batched questions and the morning brief (src/api/contract/attention-inbox.ts).
 * ALL of this feature's mock data lives here. `populated` is a working morning: approvals and a question batch
 * waiting, a finished session, a failed one; `empty` is an empty inbox and a quiet night.
 */
import type {
  AttentionBadge,
  AttentionInbox,
  AttentionInboxItem,
  BriefPreferences,
  BriefView,
  MarkAttentionReadRequest,
  MorningBrief,
  QuestionBatchPart,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const ago = (minutes: number) => new Date(MOCK_EPOCH_MS - minutes * 60_000).toISOString();

export const SAMPLE_BATCH: QuestionBatchPart = {
  type: 'question_batch',
  id: 'batch-001',
  askedBy: null,
  attentionId: 'att-003',
  questions: [
    {
      id: 'batch-001-q1',
      question: 'Which database should the migration run against?',
      assumption: 'Assumed: the staging database.',
      options: [
        { id: 'batch-001-q1-o1', label: 'Staging', recommended: true },
        { id: 'batch-001-q1-o2', label: 'Production', recommended: false },
      ],
      blocking: false,
      status: 'open',
      answer: null,
      overturned: null,
    },
    {
      id: 'batch-001-q2',
      question: 'Should the old endpoint stay for one release?',
      assumption: 'Assumed: yes, kept for one release.',
      options: [],
      blocking: false,
      status: 'open',
      answer: null,
      overturned: null,
    },
  ],
};

export const SAMPLE_ITEMS: readonly AttentionInboxItem[] = [
  {
    id: 'att-001',
    kind: 'permission',
    projectId: 'project-001',
    source: { kind: 'session', sessionId: 'session-001' },
    title: 'Permission needed: Fix the login redirect',
    personId: 'user-001',
    partId: 'perm-001',
    status: 'open',
    urgency: 'high',
    createdAt: ago(4),
    resolvedAt: null,
    read: false,
  },
  {
    id: 'att-002',
    kind: 'permission',
    projectId: 'org-001',
    source: { kind: 'run', runId: 'approval-001' },
    title: 'Deploy the preview build to the team host',
    personId: 'user-001',
    partId: 'approval-001',
    status: 'open',
    urgency: 'normal',
    createdAt: ago(25),
    resolvedAt: null,
    read: false,
  },
  {
    id: 'att-003',
    kind: 'question_batch',
    projectId: 'project-001',
    source: { kind: 'session', sessionId: 'session-002' },
    title: 'The agent has questions for you',
    personId: 'user-001',
    partId: 'batch-001',
    status: 'open',
    urgency: 'normal',
    createdAt: ago(61),
    resolvedAt: null,
    read: true,
  },
  {
    id: 'att-004',
    kind: 'review',
    projectId: 'project-001',
    source: { kind: 'session', sessionId: 'session-003' },
    title: 'Add the export button finished',
    personId: 'user-001',
    partId: null,
    status: 'open',
    urgency: 'normal',
    createdAt: ago(190),
    resolvedAt: null,
    read: true,
  },
  {
    id: 'att-005',
    kind: 'supervisor',
    projectId: 'project-002',
    source: { kind: 'session', sessionId: 'session-004' },
    title: 'Upgrade the build tool stopped with a failure',
    personId: 'user-001',
    partId: null,
    status: 'open',
    urgency: 'high',
    createdAt: ago(420),
    resolvedAt: null,
    read: false,
  },
];

export const SAMPLE_BADGE: AttentionBadge = { unread: 3, open: 5 };

export const getAttentionMock = {
  populated: { items: SAMPLE_ITEMS, badge: SAMPLE_BADGE },
  empty: { items: [], badge: { unread: 0, open: 0 } },
  error: apiError('server', 'The inbox could not be read.', 'mock-req-attention', true),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<AttentionInbox>;

export const getAttentionBadgeMock = {
  populated: SAMPLE_BADGE,
  empty: { unread: 0, open: 0 },
  error: apiError('server', 'The count could not be read.', 'mock-req-attention-badge', true),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<AttentionBadge>;

export const markAttentionReadMutation = {
  success: { unread: 0, open: 5 },
  error: apiError('server', 'The inbox could not be updated.', 'mock-req-attention-read', true),
} satisfies MockMutationVariants<AttentionBadge>;

export const dismissAttentionMutation = {
  success: { unread: 2, open: 4 },
  error: apiError('not_found', 'That item does not exist.', 'mock-req-attention-dismiss', false),
} satisfies MockMutationVariants<AttentionBadge>;

export const getAttentionBatchMock = {
  populated: SAMPLE_BATCH,
  empty: SAMPLE_BATCH,
  error: apiError('not_found', 'That batch does not exist.', 'mock-req-attention-batch', false),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<QuestionBatchPart>;

export const answerAttentionQuestionMutation = {
  success: SAMPLE_BATCH,
  error: apiError('conflict', 'That question was already answered.', 'mock-req-attention-answer', false),
} satisfies MockMutationVariants<QuestionBatchPart>;

export const SAMPLE_PREFERENCES: BriefPreferences = { enabled: true, hour: 7, timeZone: 'America/Chicago' };

const entry = (title: string, projectId: string, sessionId: string, minutes: number) => ({
  title,
  projectId,
  sessionId,
  at: ago(minutes),
});

export const SAMPLE_BRIEF: MorningBrief = {
  id: 'brief-001',
  day: '2026-09-30',
  timeZone: 'America/Chicago',
  generatedAt: ago(5),
  from: ago(24 * 60 + 5),
  to: ago(5),
  finished: [
    entry('Add the export button', 'project-001', 'session-003', 540),
    entry('Tidy the settings copy', 'project-001', 'session-005', 700),
  ],
  failed: [entry('Upgrade the build tool', 'project-002', 'session-004', 420)],
  waiting: [entry('The agent has questions for you', 'project-001', 'session-002', 61)],
  cost: { usd: 4.82, calls: 138, unpricedCalls: 2 },
  quiet: false,
};

export const SAMPLE_QUIET_BRIEF: MorningBrief = {
  ...SAMPLE_BRIEF,
  id: 'brief-002',
  finished: [],
  failed: [],
  waiting: [],
  cost: { usd: 0, calls: 0, unpricedCalls: 0 },
  quiet: true,
};

export const getMorningBriefMock = {
  populated: { brief: SAMPLE_BRIEF, preferences: SAMPLE_PREFERENCES },
  empty: { brief: SAMPLE_QUIET_BRIEF, preferences: SAMPLE_PREFERENCES },
  error: apiError('server', 'The brief could not be read.', 'mock-req-brief', true),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<BriefView>;

export const updateBriefPreferencesMutation = {
  success: SAMPLE_PREFERENCES,
  error: apiError('validation', 'That is not a time zone.', 'mock-req-brief-prefs', false),
} satisfies MockMutationVariants<BriefPreferences>;

/** The batch with one question answered (null: no such open question). An answer other than the assumption makes a follow-up. */
export function answeredBatch(
  batch: QuestionBatchPart,
  questionId: string,
  answer: { readonly optionIds: readonly string[]; readonly text: string | null },
): QuestionBatchPart | null {
  const question = batch.questions.find((entry) => entry.id === questionId);
  if (question?.status !== 'open') return null;
  const assumed = question.options.filter((option) => option.recommended).map((option) => option.id);
  const overturns =
    (answer.text?.trim() ?? '') !== '' || answer.optionIds.some((optionId) => !assumed.includes(optionId));
  return {
    ...batch,
    questions: batch.questions.map((entry) =>
      entry.id === questionId
        ? {
            ...entry,
            status: 'answered',
            answer: { optionIds: answer.optionIds, text: answer.text },
            overturned: overturns
              ? { taskId: `task-${questionId}`, title: `Redo with the answer: ${question.question}` }
              : null,
          }
        : entry,
    ),
  };
}

/** The items with some (or every one) marked read. */
export function readItems(
  items: readonly AttentionInboxItem[],
  request: MarkAttentionReadRequest,
): readonly AttentionInboxItem[] {
  const ids = 'ids' in request ? request.ids : null;
  return items.map((item) => (ids === null || ids.includes(item.id) ? { ...item, read: true } : item));
}

/** Whether `timeZone` is one the runtime knows. */
export function isKnownTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function createAttentionInboxMocks() {
  return {
    getAttention: getAttentionMock,
    getAttentionBadge: getAttentionBadgeMock,
    markAttentionRead: markAttentionReadMutation,
    dismissAttention: dismissAttentionMutation,
    getAttentionBatch: getAttentionBatchMock,
    answerAttentionQuestion: answerAttentionQuestionMutation,
    getMorningBrief: getMorningBriefMock,
    updateBriefPreferences: updateBriefPreferencesMutation,
    // @gen:mock-variants
  };
}
