/**
 * Stub data for a project's index and systems (src/api/contract/knowledge-index.ts). ALL its mock data lives here.
 * The populated sample project is indexed with words and vectors, a few files left out by named rules, one file cut at
 * the size bound, two confirmed systems (one with a touching file) and a suggestion. The empty variant is a project
 * whose first index is queued: nothing indexed yet, which the status says.
 */
import type {
  DetectKnowledgeSystemsResult,
  KnowledgeIndexSearchResult,
  KnowledgeIndexStatus,
  KnowledgeItemSystems,
  KnowledgeSystem,
  KnowledgeSystemList,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (minutesAgo: number) => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();

export const KNOWLEDGE_INDEX_BASE_ID = 'kb-sample-project-index';

/** The id a system the mock saves gets (its key, slugged). */
export const knowledgeSystemIdFor = (key: string): string => `ksys-${key.replace(/[^a-z0-9]+/g, '-')}`;
/** The id a rule saved with a system gets (its position in the list). */
export const knowledgeRuleIdFor = (index: number): string => `krule-${String(index)}`;

export const SAMPLE_KNOWLEDGE_INDEX: KnowledgeIndexStatus = {
  projectId: SAMPLE_PROJECT_ID,
  knowledgeBaseId: KNOWLEDGE_INDEX_BASE_ID,
  status: 'idle',
  offReason: null,
  headCommit: '6b16932b4c1e',
  indexedAt: at(12),
  stale: false,
  files: { total: 1_284, indexed: 1_231, pending: 0, lexicalOnly: 22, skipped: 53 },
  skipped: { lockfile: 2, binary: 41, vendored: 8, 'app-data': 2, generated: 14, 'data-large': 6, minified: 2 },
  truncatedPaths: ['fixtures/huge-dump.txt'],
  chunks: { total: 9_412, embeddable: 9_120, embedded: 9_120 },
  vectors: { state: 'on', model: 'qwen3-embedding-8b (768)', note: null, estimateUsd: null },
  symbols: { total: 6_201, fallback: 37, edges: 18_440 },
  systems: { confirmed: 2, suggested: 1, untaggedFiles: 14 },
  reranker: { id: 'fireworks:accounts/fireworks/models/qwen3-reranker-8b', note: null },
  lastError: null,
};

const QUEUED_INDEX: KnowledgeIndexStatus = {
  ...SAMPLE_KNOWLEDGE_INDEX,
  status: 'queued',
  headCommit: null,
  indexedAt: null,
  files: { total: 0, indexed: 0, pending: 0, lexicalOnly: 0, skipped: 0 },
  skipped: {},
  truncatedPaths: [],
  chunks: { total: 0, embeddable: 0, embedded: 0 },
  vectors: { state: 'off', model: null, note: 'Nothing is indexed yet.', estimateUsd: null },
  symbols: { total: 0, fallback: 0, edges: 0 },
  systems: { confirmed: 0, suggested: 0, untaggedFiles: 0 },
};

export const SAMPLE_KNOWLEDGE_SYSTEMS: readonly KnowledgeSystem[] = [
  {
    id: 'ksys-server',
    key: 'server',
    name: 'Server',
    description: 'The API server and its modules.',
    kind: 'app',
    parentId: null,
    areaId: 'area-server',
    status: 'confirmed',
    source: 'area',
    aliases: ['@sample/server'],
    rules: [{ id: 'krule-server', kind: 'path-glob', pattern: 'apps/server/**', role: 'home', source: 'detected' }],
    counts: { files: 412, symbols: 2_310, chunks: 3_190 },
  },
  {
    id: 'ksys-tabletop',
    key: 'plugin:tabletop',
    name: 'tabletop',
    description: 'The tabletop game plugin.',
    kind: 'plugin',
    parentId: null,
    areaId: 'area-tabletop',
    status: 'confirmed',
    source: 'area',
    aliases: [],
    rules: [
      { id: 'krule-tabletop', kind: 'path-glob', pattern: 'plugins/tabletop/**', role: 'home', source: 'detected' },
    ],
    counts: { files: 188, symbols: 940, chunks: 1_402 },
  },
  {
    id: 'ksys-ui',
    key: 'ui',
    name: '@sample/ui',
    description: '',
    kind: 'package',
    parentId: null,
    areaId: 'area-ui',
    status: 'suggested',
    source: 'workspace',
    aliases: ['@sample/ui'],
    rules: [{ id: 'krule-ui', kind: 'path-glob', pattern: 'packages/ui/**', role: 'home', source: 'detected' }],
    counts: { files: 96, symbols: 510, chunks: 701 },
  },
];

const systemList = (systems: readonly KnowledgeSystem[]): KnowledgeSystemList => ({
  projectId: SAMPLE_PROJECT_ID,
  systems,
  canManage: true,
});

const SEARCH_RESULT: KnowledgeIndexSearchResult = {
  hits: [
    {
      chunkId: 'kchunk-1',
      base: 'sample (project index)',
      path: 'apps/server/src/rooms/join.ts',
      document: null,
      startLine: 12,
      endLine: 48,
      symbol: { name: 'joinRoom', qualifiedName: 'joinRoom', kind: 'function' },
      headingPath: 'joinRoom',
      kind: 'code',
      systems: [
        { key: 'server', role: 'home' },
        { key: 'plugin:tabletop', role: 'touches' },
      ],
      snippet: 'export async function joinRoom(room: RoomId, player: PlayerId) {\n  …\n}',
      score: 0.91,
      why: ['lexical#1', 'symbol#1', 'vector#3', 'rerank 0.91'],
    },
    {
      chunkId: 'kchunk-2',
      base: 'sample (project index)',
      path: 'apps/server/CLAUDE.md',
      document: null,
      startLine: 30,
      endLine: 44,
      symbol: null,
      headingPath: 'Server › Rooms',
      kind: 'doc',
      systems: [{ key: 'server', role: 'home' }],
      snippet: '## Rooms\n\nA player joins a room through joinRoom, which checks the room is open …',
      score: 0.62,
      why: ['lexical#3', 'vector#1', 'rerank 0.62'],
    },
  ],
  report: {
    searched: ['sample (project index)'],
    scope: null,
    candidates: { lexical: 150, vector: 150, symbol: 3, path: 0 },
    reranked: true,
    rerankNote: null,
    vectors: 'on',
    vectorsNote: null,
    index: { headCommit: '6b16932b4c1e', indexedAt: at(12), pendingFiles: 0, stale: false },
    truncated: false,
    ms: { lexical: 9, vector: 21, rerank: 640, total: 702 },
  },
};

/** A search that matched nothing (the mock answers it for a query with no word of the sample hits). */
export const EMPTY_KNOWLEDGE_SEARCH: KnowledgeIndexSearchResult = {
  hits: [],
  report: {
    ...SEARCH_RESULT.report,
    candidates: { lexical: 0, vector: 0, symbol: 0, path: 0 },
    reranked: false,
    rerankNote: 'nothing to rerank',
  },
};

const ITEM_SYSTEMS: KnowledgeItemSystems = {
  path: 'apps/server/src/rooms/join.ts',
  systems: [
    { key: 'server', role: 'home', source: 'path-rule', confidence: 0.95, evidence: 'apps/server/**' },
    {
      key: 'plugin:tabletop',
      role: 'touches',
      source: 'import-graph',
      confidence: 0.7,
      evidence: 'imported by plugins/tabletop/server/lobby.ts (2 edges)',
    },
  ],
};

export const KNOWLEDGE_INDEX_ERRORS = {
  notFound: apiError('not_found', 'The project does not exist.', 'mock-req-kindex', false),
  systemNotFound: apiError('not_found', 'The system does not exist.', 'mock-req-ksys', false),
};

export function createKnowledgeIndexMocks() {
  const server = SAMPLE_KNOWLEDGE_SYSTEMS[0] as KnowledgeSystem;
  return {
    getKnowledgeIndex: {
      populated: SAMPLE_KNOWLEDGE_INDEX,
      empty: QUEUED_INDEX,
      error: apiError('unavailable', 'The project index is temporarily unavailable.', 'mock-req-kindex-get', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<KnowledgeIndexStatus>,
    reindexKnowledge: {
      success: { ...SAMPLE_KNOWLEDGE_INDEX, status: 'queued' },
      error: apiError('unavailable', 'The project folder could not be read.', 'mock-req-kindex-reindex', true),
    } satisfies MockMutationVariants<KnowledgeIndexStatus>,
    approveKnowledgeEmbedding: {
      success: { ...SAMPLE_KNOWLEDGE_INDEX, vectors: { ...SAMPLE_KNOWLEDGE_INDEX.vectors, state: 'partial' } },
      error: apiError('conflict', 'The estimate changed: look at it again.', 'mock-req-kindex-approve', false),
    } satisfies MockMutationVariants<KnowledgeIndexStatus>,
    searchKnowledgeIndex: {
      success: SEARCH_RESULT,
      error: apiError('unavailable', 'The search is temporarily unavailable.', 'mock-req-kindex-search', true),
    } satisfies MockMutationVariants<KnowledgeIndexSearchResult>,
    listKnowledgeSystems: {
      populated: systemList(SAMPLE_KNOWLEDGE_SYSTEMS),
      empty: systemList([]),
      error: apiError('unavailable', 'The systems are temporarily unavailable.', 'mock-req-ksys-list', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<KnowledgeSystemList>,
    saveKnowledgeSystem: {
      success: server,
      error: apiError('validation', 'That key is already a system of this project.', 'mock-req-ksys-save', false),
    } satisfies MockMutationVariants<KnowledgeSystem>,
    setKnowledgeSystemStatus: {
      success: server,
      error: apiError('forbidden', 'You cannot change this project.', 'mock-req-ksys-status', false),
    } satisfies MockMutationVariants<KnowledgeSystem>,
    mergeKnowledgeSystems: {
      success: server,
      error: apiError('validation', 'A system cannot be merged into itself.', 'mock-req-ksys-merge', false),
    } satisfies MockMutationVariants<KnowledgeSystem>,
    deleteKnowledgeSystem: {
      success: { id: server.id },
      error: KNOWLEDGE_INDEX_ERRORS.systemNotFound,
    } satisfies MockMutationVariants<{ readonly id: string }>,
    getKnowledgeItemSystems: {
      populated: ITEM_SYSTEMS,
      empty: { path: ITEM_SYSTEMS.path, systems: [] },
      error: apiError('not_found', 'That file is not in the index.', 'mock-req-kitem', false),
      loading: { delayMs: 800 },
    } satisfies MockVariants<KnowledgeItemSystems>,
    setKnowledgeItemSystems: {
      success: ITEM_SYSTEMS,
      error: apiError('validation', 'No such system in this project.', 'mock-req-kitem-set', false),
    } satisfies MockMutationVariants<KnowledgeItemSystems>,
    detectKnowledgeSystems: {
      success: { added: 1, systems: SAMPLE_KNOWLEDGE_SYSTEMS } satisfies DetectKnowledgeSystemsResult,
      error: apiError('unavailable', 'The project folder could not be read.', 'mock-req-ksys-detect', true),
    } satisfies MockMutationVariants<DetectKnowledgeSystemsResult>,
  };
}
