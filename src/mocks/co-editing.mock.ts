/**
 * Stub data for the Shared files panel (A4g.9): ALL of its mock data, keyed by endpoint id. The populated panel is
 * one file two agents share for one feature: each holds a region, the copy is two edits ahead of the disk, and the
 * checks after the last change found a type error while the affected tests passed. Timestamps are fixed relative to
 * MOCK_EPOCH_MS.
 */
import type {
  CodeSharedEditResult,
  CodeSharedFile,
  CodeSharedFileDetail,
  CodeSharedFileList,
  CodeSharedPathRequest,
  CodeSharedPerson,
  CodeSharedSync,
  CodeSharedWritten,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const at = (minutes: number): string => new Date(MOCK_EPOCH_MS + minutes * MINUTE_MS).toISOString();

export const SAMPLE_SHARED_TEXT = [
  'export function base(price: number): number {',
  '  return price as unknown as string;',
  '}',
  '',
  'export function tax(price: number): number {',
  '  const rate = 1.2;',
  '  return Math.round(price * rate * 100) / 100;',
  '}',
  '',
].join('\n');

/** Sam, on the sample file beside the agents (the viewer is added by the mock backend). */
export const SAMPLE_SHARED_PEOPLE: readonly CodeSharedPerson[] = [
  { id: 'person-sam', name: 'Sam', slot: 1, joinedAt: at(-3), cursor: { anchor: 100, head: 100 } },
];

export const SAMPLE_SHARED_FILE: CodeSharedFile = {
  path: 'src/pricing.ts',
  featureId: 'feature-pricing',
  revision: 7,
  writtenRevision: 5,
  lastCommit: '4f2a91c',
  checking: false,
  participants: [
    { agentId: 'sess-ann', name: 'Ann', joinedAt: at(-30) },
    { agentId: 'sess-bo', name: 'Bo', joinedAt: at(-28) },
  ],
  people: SAMPLE_SHARED_PEOPLE,
  claims: [
    {
      id: 'claim-ann',
      agentId: 'sess-ann',
      start: 0,
      end: 82,
      startLine: 1,
      endLine: 3,
      expiresAt: at(2),
      note: 'return type',
    },
    {
      id: 'claim-bo',
      agentId: 'sess-bo',
      start: 84,
      end: 192,
      startLine: 5,
      endLine: 8,
      expiresAt: at(1),
      note: 'tax rate',
    },
  ],
  lastCheck: {
    revision: 7,
    covers: [6, 7],
    typecheck: {
      status: 'failed',
      output: "src/pricing.ts(2,3): error TS2322: Type 'string' is not assignable to type 'number'.",
      durationMs: 1_840,
    },
    tests: { status: 'passed', output: '# pass 3\n# fail 0', durationMs: 620, files: ['src/pricing.test.ts'] },
  },
};

export function createCoEditingMocks() {
  return {
    listCodeSharedFiles: {
      populated: { data: [SAMPLE_SHARED_FILE] },
      empty: { data: [] },
      error: apiError('unavailable', 'Shared files are temporarily unavailable.', 'mock-req-shared', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CodeSharedFileList>,
    getCodeSharedFile: {
      populated: { ...SAMPLE_SHARED_FILE, text: SAMPLE_SHARED_TEXT },
      empty: { ...SAMPLE_SHARED_FILE, participants: [], people: [], claims: [], lastCheck: null, text: '' },
      error: apiError('not_found', 'Nobody shares that file.', 'mock-req-shared-file', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CodeSharedFileDetail>,
    syncCodeSharedFile: {
      success: {
        revision: 7,
        writtenRevision: 5,
        text: SAMPLE_SHARED_TEXT,
        ops: [],
        you: 'mock-me',
        people: SAMPLE_SHARED_PEOPLE,
        agents: SAMPLE_SHARED_FILE.participants,
        claims: SAMPLE_SHARED_FILE.claims,
        checking: false,
        lastCheck: SAMPLE_SHARED_FILE.lastCheck,
      },
      error: apiError('not_found', 'Nobody is editing that file together.', 'mock-req-sync', false),
    } satisfies MockMutationVariants<CodeSharedSync>,
    editCodeSharedFile: {
      success: { revision: 8, applied: 1 },
      error: apiError('conflict', 'held: that range is inside an agent’s claim', 'mock-req-edit', false),
    } satisfies MockMutationVariants<CodeSharedEditResult>,
    leaveCodeSharedFile: {
      success: { path: SAMPLE_SHARED_FILE.path },
      error: apiError('not_found', 'The project was not found.', 'mock-req-leave-file', false),
    } satisfies MockMutationVariants<CodeSharedPathRequest>,
    writeCodeSharedFile: {
      success: { revision: 7 },
      error: apiError('conflict', 'disk_conflict: the file changed on disk', 'mock-req-write-file', false),
    } satisfies MockMutationVariants<CodeSharedWritten>,
    // @gen:mock-variants
  };
}
