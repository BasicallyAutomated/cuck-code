/**
 * `@cuckcode/agent-runtime/subagents` (A2.6): the crew — roles, budgets, the concurrency cap, worktrees through the
 * `GitPort`, and the cost roll-up — plus the spend meter it reads and the two tools a model uses to start subagents
 * and wait for them. docs/architecture/agent-runtime.md § Subagents is the prose.
 */
export { createCrew, parentSteerText, RECENT_STEPS, WORKER_FIRST_WORD_MS } from './crew.ts';
export type { CrossProjectPort, Crew, CrewOptions, CrewRuntime, OpenedProject, WorkerLanePort } from './crew.ts';
export { cataloguePrice, createSpendMeter, sessionOfContext } from './meter.ts';
export type { CallGate, CallRecord, PriceCall, SpendMeter } from './meter.ts';
export { createSlotQueue } from './slots.ts';
export type { SlotQueue } from './slots.ts';
export { describeCall } from './describe.ts';
export { ladderLine, modelLine, subagentToolSet } from './tools.ts';
export {
  agentPickOf,
  climbAfterTurn,
  createLadderRouting,
  LADDER_REVIEW_REASON,
  LADDER_ROUTER_REASON,
  retryMessage,
} from './ladder.ts';
export type { JudgeInput, LadderConfig, LadderDecisions, LadderRouting, LadderSpec } from './ladder.ts';
export { explainSubagentModel, ROLE_KIND, routeSubagent } from './routing.ts';
export type { SubagentRouting, SubagentSignals } from './routing.ts';
export type {
  ClaudeCodeAsk,
  ClaudeSubagents,
  NamedClaudeAccount,
  CrewDirectory,
  LadderMenu,
  MessageInput,
  MessageResult,
  PersonWrote,
  StartInput,
  StillRunning,
  WaitAnswer,
  WaitInput,
  StartResult,
  WaitResult,
  WorkerTools,
  LadderMenuEntry,
} from './tools.ts';
export { matchWorkerModel, NEAR_MATCHES, personAskedFor, wordsOf } from './worker-match.ts';
export type { WorkerCatalogueModel } from './worker-match.ts';
export { PARENT_BY_REQUEST, PARENT_BY_REQUEST_SKILL } from './parent-protocol.ts';
export { CLAUDE_CODE_MODEL_WORDS, usesProjectDefault } from './harness.ts';
export { parentRequestOf } from './parent-trigger.ts';
export {
  admitNamedWorker,
  claudeCodeOf,
  claudeCodeReason,
  decideEscalation,
  DEFAULT_CORRECTION_ROUNDS,
  DEFAULT_ESCALATION_FRONTIER,
  onFrontier,
  parentDecides,
  PERSON_PICKED_REASON,
  PROJECT_DEFAULT_REASON,
  tokensOf,
  withParentDecides,
  workerCardOf,
  workerModelChoice,
  workerOf,
  workerReason,
  workerSpendOf,
  workerTier,
  workerTierOf,
} from './worker.ts';
export type {
  EscalationDecision,
  EscalationInput,
  NamedWorkerDecision,
  NamedWorkerInput,
  ResolveWorkerModel,
  RoutingHooks,
  TokenCount,
  WorkerCandidate,
  WorkerCard,
  WorkerModelMatch,
  WorkerSpend,
  WorkerSpendMember,
} from './worker.ts';
export type {
  AskedBy,
  CrewAskPerson,
  CrewMember,
  CrewState,
  CrewStatus,
  FollowUpRequest,
  StartRequest,
  StopCause,
  SubagentHandle,
  SubagentOutcome,
  SubagentProgress,
  WaitLimit,
} from './types.ts';
