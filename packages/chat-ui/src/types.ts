/**
 * The message and part types the chat kit renders: the app's API contract shapes, through the UI kit's generated
 * copy (`@cuckcode/ui/internal/contract/app-contract.generated.ts`, `pnpm kit-contract`), so the kit's code never
 * imports `src/api` and a host's tsc resolves every one inside the packages: this file is the ONE seam (A2.19). A host that is not this app (AutoHUB's LLM
 * Chat, C1e.1) maps its own rows onto these shapes in its `SessionTransport`.
 */
export type {
  AgentPart,
  AgentPartAction,
  AgentPartType,
  ApiErrorBody,
  Id,
  IsoTimestamp,
  Message,
  MessageAuthor,
  MessagePart,
  MessagePartType,
  MessageRole,
  MessageStatus,
  StreamLifecycleEvent,
  StreamOutcome,
  SubagentEscalation,
  SubagentStatus,
  SubagentSummary,
  SubagentWorker,
  WorkerSpendSummary,
} from '@cuckcode/ui/internal/contract/app-contract.generated.ts';
