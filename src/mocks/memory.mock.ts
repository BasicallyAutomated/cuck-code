/**
 * Stub data for shared memory (GET/POST /v1/memory/items, GET/PATCH/DELETE /v1/memory/items/:memoryId, POST
 * /v1/memory/items/:memoryId/decision). ALL memory mock data lives here. `populated` is a small organization's notes
 * across the four anchors (a machine's too) and every status, one of them pinned; `empty` has none (the screens'
 * empty state).
 */
import type {
  SharedMemory,
  SharedMemoryCounts,
  SharedMemoryDetail,
  SharedMemoryPage,
  SharedMemoryPins,
  SharedMemoryRevision,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const day = (n: number) => new Date(MOCK_EPOCH_MS - n * 86_400_000).toISOString();

function note(partial: Pick<SharedMemory, 'id' | 'text' | 'kind' | 'anchor'> & Partial<SharedMemory>): SharedMemory {
  return {
    area: null,
    status: 'published',
    sourceKind: 'person',
    confidence: 0.9,
    toolName: null,
    supersededBy: null,
    learnedFrom: 'user-001',
    canEdit: true,
    pinned: false,
    createdAt: day(3),
    updatedAt: day(3),
    ...partial,
  };
}

/** The sample viewer, organization, project and the one note with a history: the worker reads these, it holds no strings. */
export const MEMORY_MOCK_IDS = {
  viewer: 'user-001',
  organization: 'org-001',
  project: 'project-001',
  machine: 'm_build01',
  withHistory: 'mem-007',
} as const;

export const SHARED_MEMORIES: readonly SharedMemory[] = [
  note({
    id: 'mem-001',
    kind: 'preference',
    anchor: { kind: 'person', id: 'user-001' },
    text: 'Prefers short answers with the command first.',
    pinned: true,
    createdAt: day(1),
    updatedAt: day(1),
  }),
  note({
    id: 'mem-002',
    kind: 'fact',
    anchor: { kind: 'project', id: 'project-001' },
    text: 'Migrations run before every deploy; the staging database resets nightly.',
    createdAt: day(2),
    updatedAt: day(2),
  }),
  note({
    id: 'mem-003',
    kind: 'procedure',
    anchor: { kind: 'project', id: 'project-001' },
    text: 'Release notes go in CHANGELOG.md under the next version heading.',
    sourceKind: 'model',
    confidence: 0.72,
    createdAt: day(4),
    updatedAt: day(4),
  }),
  note({
    id: 'mem-004',
    kind: 'tool',
    toolName: 'run_tests',
    anchor: { kind: 'organization', id: 'org-001' },
    text: 'run_tests accepts a path to run a subset quickly.',
    createdAt: day(5),
    updatedAt: day(5),
  }),
  note({
    id: 'mem-005',
    kind: 'fact',
    anchor: { kind: 'organization', id: 'org-001' },
    text: 'Invoices are approved by the project manager before they are posted.',
    learnedFrom: 'user-002',
    canEdit: false,
    createdAt: day(6),
    updatedAt: day(6),
  }),
  note({
    id: 'mem-006',
    kind: 'fact',
    anchor: { kind: 'project', id: 'project-001' },
    text: 'The vendor prefers invoices on the first of the month.',
    status: 'review',
    sourceKind: 'file',
    confidence: 0.41,
    createdAt: day(0),
    updatedAt: day(0),
  }),
  note({
    id: 'mem-007',
    kind: 'fact',
    anchor: { kind: 'project', id: 'project-001' },
    text: 'The staging database is db-one.',
    status: 'superseded',
    supersededBy: 'mem-008',
    createdAt: day(9),
    updatedAt: day(2),
  }),
  note({
    id: 'mem-008',
    kind: 'fact',
    anchor: { kind: 'project', id: 'project-001' },
    text: 'The staging database is db-two.',
    createdAt: day(2),
    updatedAt: day(2),
  }),
  note({
    id: 'mem-009',
    kind: 'tool',
    toolName: 'run_on_machine',
    anchor: { kind: 'machine', id: 'm_build01' },
    text: 'On build01, run_on_machine needs shell: true; a tool call there fails asking for its folder.',
    sourceKind: 'model',
    confidence: 0.82,
    createdAt: day(1),
    updatedAt: day(1),
  }),
  note({
    id: 'mem-010',
    kind: 'fact',
    anchor: { kind: 'machine', id: 'm_build01' },
    text: 'build01 is an AlmaLinux 9 workstation with an RTX 5090; projects live in /srv/work.',
    createdAt: day(2),
    updatedAt: day(2),
  }),
];

/** The sample machine's profile (what the fixed block and the machine tools read for it). */
export const MACHINE_PROFILE_MOCK =
  'build01 is an AlmaLinux 9 workstation with an RTX 5090. Projects live in /srv/work. run_on_machine there needs shell: true.';

export function countsOf(memories: readonly SharedMemory[]): SharedMemoryCounts {
  const n = (status: SharedMemory['status']) => memories.filter((m) => m.status === status).length;
  return { published: n('published'), review: n('review'), superseded: n('superseded'), forgotten: n('forgotten') };
}

/** The pins' budget the server keeps (packages/memory's PINNED_MAX_CHARS). */
export const PINS_BUDGET_CHARS = 1_200;

export function pinsOf(memories: readonly SharedMemory[]): SharedMemoryPins {
  const pinned = memories.filter((m) => m.pinned && m.status === 'published');
  let used = 0;
  let inBlock = 0;
  for (const m of pinned) {
    if (used + m.text.length + 3 > PINS_BUDGET_CHARS) continue;
    used += m.text.length + 3;
    inBlock += 1;
  }
  return { pinned: pinned.length, inBlock, budgetChars: PINS_BUDGET_CHARS, usedChars: used };
}

const NO_PINS: SharedMemoryPins = { pinned: 0, inBlock: 0, budgetChars: PINS_BUDGET_CHARS, usedChars: 0 };

const page = (memories: readonly SharedMemory[]): SharedMemoryPage => ({
  memories: memories.filter((m) => m.status !== 'forgotten'),
  next: null,
  counts: countsOf(memories),
  pins: pinsOf(memories),
  profile: null,
});

export const listSharedMemoriesMock = {
  populated: page(SHARED_MEMORIES),
  empty: {
    memories: [],
    next: null,
    counts: { published: 0, review: 0, superseded: 0, forgotten: 0 },
    pins: NO_PINS,
    profile: null,
  },
  error: apiError('unavailable', 'Memory is unavailable right now.', 'mock-req-list-shared-memories', true),
  loading: { delayMs: 1_600 },
} satisfies MockVariants<SharedMemoryPage>;

const REVISIONS: readonly SharedMemoryRevision[] = [
  {
    id: 'rev-001',
    change: 'create',
    actorKind: 'ai',
    before: null,
    after: 'The staging database is db-one.',
    at: day(9),
  },
  {
    id: 'rev-002',
    change: 'supersede',
    actorKind: 'person',
    before: 'The staging database is db-one.',
    after: 'The staging database is db-two.',
    at: day(2),
  },
];

export const getSharedMemoryMock: MockVariants<SharedMemoryDetail> & {
  readonly revisions: readonly SharedMemoryRevision[];
} = {
  populated: {
    memory:
      SHARED_MEMORIES[6] ?? note({ id: 'mem-x', kind: 'fact', anchor: { kind: 'person', id: 'user-001' }, text: '-' }),
    revisions: REVISIONS,
  },
  empty: {
    memory:
      SHARED_MEMORIES[0] ?? note({ id: 'mem-x', kind: 'fact', anchor: { kind: 'person', id: 'user-001' }, text: '-' }),
    revisions: [],
  },
  error: apiError('not_found', 'No such memory.', 'mock-req-get-shared-memory', false),
  loading: { delayMs: 1_600 },
  revisions: REVISIONS,
};

const first =
  SHARED_MEMORIES[0] ?? note({ id: 'mem-x', kind: 'fact', anchor: { kind: 'person', id: 'user-001' }, text: '-' });

export const createSharedMemoryMutation = {
  success: first,
  error: apiError('validation', 'That note could not be saved.', 'mock-req-create-shared-memory', false),
} satisfies MockMutationVariants<SharedMemory>;

export const updateSharedMemoryMutation = {
  success: first,
  error: apiError('forbidden', 'You cannot edit that memory.', 'mock-req-update-shared-memory', false),
} satisfies MockMutationVariants<SharedMemory>;

export const forgetSharedMemoryMutation = {
  success: { ...first, status: 'forgotten' },
  error: apiError('forbidden', 'You cannot forget that memory.', 'mock-req-forget-shared-memory', false),
} satisfies MockMutationVariants<SharedMemory>;

export const decideSharedMemoryMutation = {
  success: { ...first, status: 'published' },
  error: apiError('not_found', 'That memory is not waiting for review.', 'mock-req-decide-shared-memory', false),
} satisfies MockMutationVariants<SharedMemory>;

export function createMemoryMocks() {
  return {
    listSharedMemories: listSharedMemoriesMock,
    getSharedMemory: getSharedMemoryMock,
    createSharedMemory: createSharedMemoryMutation,
    updateSharedMemory: updateSharedMemoryMutation,
    forgetSharedMemory: forgetSharedMemoryMutation,
    decideSharedMemory: decideSharedMemoryMutation,
    // @gen:mock-variants
  };
}
