/**
 * Stub data for the Documents panel (A2b.2): ALL of its mock data, keyed by endpoint id. The populated panel is a
 * project whose agent wrote a brief, a plan and a handoff (the handoff twice: two sessions ended), and whose
 * decision log a person has not started. Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type { ProjectDocumentDetail, ProjectDocuments, ProjectDocumentVersion } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const at = (minutesAgo: number): string => new Date(MOCK_EPOCH_MS - minutesAgo * MINUTE_MS).toISOString();

/** The signed-in person in this data set (who an edit in the mock is by). */
export const MOCK_DOCUMENT_EDITOR = 'user-mock-me';

export const SAMPLE_HANDOFF: ProjectDocumentVersion = {
  version: 2,
  authorKind: 'agent',
  authorId: null,
  sessionId: 'session-rounding',
  createdAt: at(6),
  body: '## Where I left off\n\nRounding is done for positive numbers; negatives still round toward zero.\n\n- Next: `round(-1.5)` should give -2.\n- Tests: `src/round.test.ts` (12 passing).',
};

const BRIEF: ProjectDocumentVersion = {
  version: 1,
  authorKind: 'agent',
  authorId: null,
  sessionId: 'session-init',
  createdAt: at(2_000),
  body: '# tiny-math\n\nA small arithmetic library: add, round, parse.',
};

const PLAN: ProjectDocumentVersion = {
  version: 3,
  authorKind: 'person',
  authorId: 'user-mock-me',
  sessionId: null,
  createdAt: at(120),
  body: '1. Rounding modes\n2. Locale-aware parsing\n3. Publish 1.0',
};

const info = ({ body: _body, ...rest }: ProjectDocumentVersion) => rest;
const excerpt = (body: string) => body.split('\n').slice(0, 3).join('\n');

export const SAMPLE_DOCUMENTS: ProjectDocuments = {
  projectId: SAMPLE_PROJECT_ID,
  documents: [
    { kind: 'brief', current: info(BRIEF), excerpt: excerpt(BRIEF.body) },
    { kind: 'plan', current: info(PLAN), excerpt: excerpt(PLAN.body) },
    { kind: 'decisions', current: null, excerpt: '' },
    { kind: 'handoff', current: info(SAMPLE_HANDOFF), excerpt: excerpt(SAMPLE_HANDOFF.body) },
  ],
  canEdit: true,
};

export const SAMPLE_HANDOFF_DETAIL: ProjectDocumentDetail = {
  projectId: SAMPLE_PROJECT_ID,
  kind: 'handoff',
  current: SAMPLE_HANDOFF,
  versions: [
    info(SAMPLE_HANDOFF),
    { version: 1, authorKind: 'agent', authorId: null, sessionId: 'session-parse', createdAt: at(1_400) },
  ],
  canEdit: true,
};

const EMPTY_DOCUMENTS: ProjectDocuments = {
  projectId: SAMPLE_PROJECT_ID,
  documents: (['brief', 'plan', 'decisions', 'handoff'] as const).map((kind) => ({ kind, current: null, excerpt: '' })),
  canEdit: true,
};

export function createProjectDocumentsMocks() {
  return {
    listCodeProjectDocuments: {
      populated: SAMPLE_DOCUMENTS,
      empty: EMPTY_DOCUMENTS,
      error: apiError('unavailable', 'Project documents are temporarily unavailable.', 'mock-req-docs', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ProjectDocuments>,
    getCodeProjectDocument: {
      populated: SAMPLE_HANDOFF_DETAIL,
      empty: { projectId: SAMPLE_PROJECT_ID, kind: 'handoff', current: null, versions: [], canEdit: true },
      error: apiError('not_found', 'That document does not exist.', 'mock-req-doc', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ProjectDocumentDetail>,
    getCodeProjectDocumentVersion: {
      populated: SAMPLE_HANDOFF,
      empty: SAMPLE_HANDOFF,
      error: apiError('not_found', 'That version does not exist.', 'mock-req-doc-version', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ProjectDocumentVersion>,
    updateCodeProjectDocument: {
      success: SAMPLE_HANDOFF_DETAIL,
      error: apiError('conflict', 'Someone saved a newer version.', 'mock-req-doc-save', false),
    } satisfies MockMutationVariants<ProjectDocumentDetail>,
    // @gen:mock-variants
  };
}
