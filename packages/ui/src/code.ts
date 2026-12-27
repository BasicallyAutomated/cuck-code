/**
 * `@cuckcode/ui/code`: the coding workspace's seams for hosts (the backend a Code tab drives and the realtime
 * transport its terminals and runs stream over), plus the two helpers every backend implementation uses. The
 * components are exported from `@cuckcode/ui`.
 */
export { appendCapped, outputChannel } from './adapters/transport.ts';
export { createRealtimeTransport } from './transport/index.ts';
export type { RealtimeLink, RealtimeLinkFrame, RealtimeTransportHandle } from './transport/index.ts';
export type {
  CodeWorkspaceBackend,
  OutputSource,
  RealtimeAction,
  RealtimeEvent,
  RealtimeHandlers,
  RealtimeOffset,
  RealtimeState,
  RealtimeTransport,
  TextChunk,
  TextEnd,
  WorkspaceAgentTurn,
  WorkspaceHostPermissions,
  WorkspaceLanguage,
  WorkspaceTerminal,
  WorkspaceTestRun,
  WorkspaceUpload,
  WorkspaceUploadOutcome,
  WorkspaceUploadTarget,
} from './adapters/transport.ts';
export type {
  CodeEditorCollab,
  CollabAnswer,
  CollabApi,
  CollabClaim,
  CollabPerson,
  CollabSnapshot,
  CollabStatus,
  CollabSyncRequest,
} from './Code/CodeEditor/collab-types.ts';
