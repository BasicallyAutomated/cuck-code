export * from './commands.ts';
export { contentHash } from './hash.ts';
export { instructionFiles, knowledgePaths, isInstructionFile } from './generate.ts';
export { projectFolders } from '../project-folders.ts';
export type { ProjectFolders } from '../project-folders.ts';
export { planInit, scanned } from './proposal.ts';
export type { InitDepth, InitInput, InitItem, InitItemKind, InitProposal } from './proposal.ts';
export { knowledgeFiles, knowledgeStore } from './knowledge-store.ts';
export type {
  ApplyReport,
  InitDecision,
  KnowledgeManifest,
  KnowledgeStore,
  ModuleSnapshot,
  StoredTripwire,
} from './knowledge-store.ts';
export { moduleSnapshots, STALE_MIN_FILES, STALE_THRESHOLD, staleModules } from './staleness.ts';
export type { StaleModule } from './staleness.ts';
export { INIT_COMMAND_TIMEOUT_MS, toolHostRunner } from './tool-host-runner.ts';
