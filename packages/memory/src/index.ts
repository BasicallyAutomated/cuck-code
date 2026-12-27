/**
 * @cuckcode/memory — the memory engine shared by the app and AutoHUB's LLM Chat (docs/design/DESIGN.md § Shared
 * memory). This release is the CONTRACT: the types and the ports a host implements. The engine (supersession,
 * consolidation, retrieval, ranking) lands behind these under A1b.1–A1b.11; hosts code against the ports now.
 */
export type {
  Anchor,
  AnchorKind,
  Memory,
  MemoryDraft,
  MemoryKind,
  MemoryRevision,
  MemoryStatus,
  MemoryUsage,
  Provenance,
  RevisionActor,
  RevisionChange,
  ScoredMemory,
  SourceKind,
} from './types.ts';
export { MEMORY_KINDS } from './types.ts';
export type {
  EmbedderPort,
  ExclusionPort,
  JobsPort,
  LearningSource,
  MemoryCaller,
  MemoryCandidate,
  MemoryHost,
  MemoryJob,
  MemoryQuery,
  MemoryStoragePort,
  VisibilityFilter,
  VisibilityPort,
} from './ports.ts';
export type {
  InferOutput,
  MemoryTool,
  MemoryToolContext,
  MemoryToolName,
  MemoryToolResult,
  StandardIssue,
  StandardResult,
  StandardSchemaV1,
} from './tools/types.ts';
export { MEMORY_TOOL_NAMES } from './tools/types.ts';

// ── The engine (A1b.1–A1b.11): behaviour over the contract above ───────────────────────────────────────────────────
export type { EngineDeps } from './engine.ts';
export type {
  ExtractorModel,
  MemoryAdminPort,
  MemoryListFilter,
  MemoryPage,
  Profile,
  ProfileStorePort,
} from './engine-ports.ts';
export {
  asVisibilityFilter,
  compileScope,
  memoryVisible,
  scopeContextOf,
  scopeOf,
  scopeVisibility,
  anchorWritable,
} from './scope.ts';
export type { ScopeContext, ScopeFilter } from './scope.ts';
export { InMemoryStore, bm25, fuse, revisionChangeFor, VECTOR_FLOOR } from './store/memory-store.ts';
export {
  actorFor,
  correctMemory,
  createMemory,
  DEFAULT_REVIEW_THRESHOLD,
  editMemory,
  forgetMemory,
  MAX_MEMORY_CHARS,
  normalizeMemoryArea,
  MemoryRefusal,
  neutralise,
  pinMemory,
  provenanceFor,
  sameNote,
  statusFor,
  validateDraft,
} from './write.ts';
export { exclusionList, learnable } from './learn.ts';
export type { Learnable } from './learn.ts';
export { anchorOf, extractFrom, EXTRACT_SYSTEM, isMomentaryReading, parseProposals } from './extract.ts';
export type { Extraction, Proposal, ProposalScope, SourceContent, SourceMachine } from './extract.ts';
export { consolidate, decide, mergeDuplicates, parseDecision } from './consolidate.ts';
export type { ConsolidationReport, Decision } from './consolidate.ts';
export { publishReviewed, rejectReviewed, reviewQueue } from './review.ts';
export {
  firstLine,
  fixedBlock,
  MACHINE_PROFILE_SYSTEM,
  MACHINES_IN_BLOCK,
  PINNED_MAX_CHARS,
  pinnedNotes,
  refreshProfile,
} from './profile.ts';
export type { FixedBlockAnchors, PinnedNotes } from './profile.ts';
export { MACHINE_NOTES_BUDGET, machineMemory } from './machine.ts';
export type { MachineMemory } from './machine.ts';
export {
  AREA_BOOST,
  areaFromEvidence,
  areaVerdict,
  holds as areaHolds,
  inAreaProfile,
  profileAnchorFor,
  pathsInText,
  related as areasRelated,
  siblingAreas,
  textNamesArea,
} from './areas.ts';
export type { AreaScope, AreaVerdict } from './areas.ts';
export {
  applyAreaScope,
  buildQuery,
  cutToBudget,
  dedupe,
  DEFAULT_WEIGHTS,
  rank,
  renderNotes,
  retrieve,
} from './retrieve.ts';
export type { Retrieval, RetrievalRequest, RetrievalWeights } from './retrieve.ts';
export {
  ApiEmbedder,
  chooseEmbedder,
  CODE_QUERY_INSTRUCTION,
  EmbeddingHttpError,
  embeddingQueryText,
  embeddingText,
  MEMORY_QUERY_INSTRUCTION,
  runEmbedJob,
  safeEmbed,
  takesQueryInstruction,
  TestEmbedder,
} from './embed.ts';
export type { ApiEmbedderConfig, TestEmbedderOptions } from './embed.ts';
export {
  COHERE_RERANK_BASE,
  COHERE_RERANK_MODEL,
  CohereCompatibleReranker,
  DEFAULT_MAX_DOC_CHARS,
  DEFAULT_MAX_DOCS_PER_CALL,
  DEFAULT_RERANK_TIMEOUT_MS,
  FIREWORKS_RERANK_BASE,
  FIREWORKS_RERANK_MODEL,
  FireworksReranker,
  RerankError,
  TestReranker,
  VOYAGE_RERANK_BASE,
  VOYAGE_RERANK_MODEL,
  VoyageReranker,
} from './rerank.ts';
export type {
  HttpRerankerConfig,
  RerankerPort,
  RerankRequest,
  RerankResponse,
  RerankResult,
  TestRerankerOptions,
} from './rerank.ts';
export { rankTools, toolMemoriesFor } from './tool-memory.ts';
export type { RankedTool, ToolDescriptor } from './tool-memory.ts';
export { citationMarker, citedIds, recordFeedback, usageScore, withoutCitationMarkers } from './usage.ts';
export type { FeedbackInput, FeedbackResult } from './usage.ts';
export { createMemoryTools } from './tools/memory-tools.ts';
export { runJob } from './jobs.ts';
export type { JobEnvironment, JobOutcome } from './jobs.ts';
export { anchorKey, cosine, estimateTokens, jaccard, tokenize } from './text.ts';
export { SqliteMemoryStore, SQLITE_SCHEMA, visibilitySql } from './store/sqlite-store.ts';
export type { SqliteDatabase, SqliteStatement } from './store/sqlite-store.ts';
