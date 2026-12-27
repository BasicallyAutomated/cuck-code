/**
 * @cuckcode/agent-runtime — one agent behind two surfaces (A2.1, docs/design/DESIGN.md § One agent runtime): the
 * loop, the tool layer, modes and the reviewer gate, subagent specs and ledger contexts, behind ports a host
 * implements. Imports no server, app or desktop code (A2.34's boundary test). Prose: docs/architecture/agent-runtime.md.
 *
 * Entry points: `.` (this), `./ports` (the ports), `./profiles` (code, chat), `./tools` (the tool shape, folders,
 * the catalogue), `./testing` (fake ports).
 */
export type {
  ActionRequest,
  AgentSession,
  EscalationRecord,
  GateDecision,
  LedgerContext,
  LedgerContextKind,
  Mode,
  ModeCeiling,
  ModelStopReason,
  ModeName,
  Part,
  PartKind,
  PersonDecision,
  ProfileName,
  RuntimeEvent,
  TurnActivity,
  SessionStatus,
  Step,
  StepToolCall,
  StepToolOutcome,
  SubagentBudget,
  SubagentHarness,
  SubagentRole,
  ClaudeCodeChoice,
  ClaudeCodeEffort,
  SubagentSpec,
  ToolEffect,
  ToolTier,
  Tripwire,
  Turn,
  TurnFailureCode,
  TurnStatus,
  TurnNote,
  TurnSteer,
  WorkerModel,
} from './types.ts';
export {
  LEDGER_CONTEXT_KINDS,
  MODE_CEILING_KEYS,
  MODE_NAMES,
  MODES,
  PART_KINDS,
  SUBAGENT_HARNESSES,
  SUBAGENT_ROLES,
} from './types.ts';
export type * from './ports.ts';
export * from './contract/index.ts';
export {
  askReviewer,
  ceilingFor,
  clampMode,
  DECLINED,
  decide,
  denyRuleRefusal,
  isSensitiveTarget,
  MODE_RULES,
  modeRefusal,
  policyRefusal,
  refusalLine,
  modeRank,
  modeVerdict,
  REVIEWER_TIMEOUT_MS,
  subagentMode,
  withinCeiling,
} from './gate.ts';
export type { GateDeps, GateOutcome, ModeVerdict, Refusal } from './gate.ts';
export {
  modelReviewer,
  parseVerdict,
  REVIEWER_GUIDANCE_MAX,
  REVIEWER_MAX_OUTPUT_TOKENS,
  REVIEWER_SYSTEM,
  reviewerPrompt,
  reviewerSystem,
  pipeToShellReason,
  rootReason,
  touchesCredential,
  SCREENS,
  STRICTNESS_GUIDANCE,
} from './gate/reviewer.ts';
export {
  actionMachineId,
  actionsOf,
  boundedContext,
  callTarget,
  DEFAULT_REVIEWER_STRICTNESS,
  isReviewerStrictness,
  ownedFullMachine,
  REVIEW_ACTIONS,
  REVIEW_CONTEXT_TIMEOUT_MS,
  REVIEW_MESSAGES,
  REVIEWER_STRICTNESS_LEVELS,
  reviewMachine,
  sessionReviewContext,
} from './gate/review-context.ts';
export type { SessionReviewContextDeps } from './gate/review-context.ts';
export { approvalMemory, SESSION_APPROVALS, shapeKey } from './gate/approval-memory.ts';
export type { ApprovalMemory } from './gate/approval-memory.ts';
export {
  isSafeCommand,
  SAFE_SLEEP_MAX_S,
  splitCommand,
  stripMachineSuffix,
  unsafeReason,
} from './gate/safe-commands.ts';
export type { ReviewerGuidance, ReviewerOptions, Screen } from './gate/reviewer.ts';
export { envelopeCount, untrusted } from './gate/untrusted.ts';
export { runTurn } from './loop.ts';
export type { DrainSignal, LoopDeps, TurnIo } from './loop.ts';
export { steerText } from './loop/steer.ts';
export type { SteerFn, SteerMessage } from './loop/steer.ts';
export { MODEL_EFFORTS, offeredToSession, REASONING_BREAK } from './loop/request.ts';
export type { EffortRequest, ModelChoice, ModelEffort, RetrieveFn } from './loop/request.ts';
// The one repeat detector: the server's supervisor and the turn loop's loop breaker both read calls with it.
export { nearlySame, stableKey, trailingRepeat, worstRepeat } from './supervisor/repeats.ts';
export type { CallSeen, Repeat, TrailingCall, TrailingRepeat } from './supervisor/repeats.ts';
export {
  breakerForTurn,
  DEFAULT_LOOP_BREAKER,
  loopBreaker,
  MAX_THOUGHT_CUTS,
  PLAN_LOOP_ACTION,
  stepDown,
  WORK_LOOP_ACTION,
} from './loop/loop-breaker.ts';
export { DEFAULT_THOUGHT_LOOP, thoughtLoopAt, thoughtLoopWatch } from './loop/thought-loop.ts';
export type { ThoughtLoop, ThoughtLoopSettings } from './loop/thought-loop.ts';
export type {
  BreakerVerdict,
  CutThought,
  LoopBreaker,
  LoopBreakerSettings,
  LoopBreakerSource,
  RoundCall,
  RoundSeen,
} from './loop/loop-breaker.ts';
export { churnWatch, DEFAULT_CHURN, MIN_BLOCK_CHARS, readPath, textBlocks } from './loop/churn.ts';
export type { ChurnCall, ChurnLimits, ChurnWatch } from './loop/churn.ts';
export { isParked } from './loop/history.ts';
export {
  ReasoningFold,
  REASONING_ANNOUNCE_CHARS,
  REASONING_ANNOUNCE_MS,
  reasoningSeams,
  thinkingPartOfStep,
} from './loop/reasoning.ts';
export { activityIo, reviewerWithActivity, TURN_END_REVIEW_TARGET } from './loop/activity.ts';
export { draftTarget } from './loop/request.ts';
export type { ThinkingPart, ThinkingSink } from './loop/reasoning.ts';
export { createRuntime, ledgerFor, ModeRefused } from './runtime.ts';
export type * from './journal/index.ts';
export { memoryJournal, openTurnsOf, replayTurn, sessionHistory, sqliteJournal } from './journal/index.ts';
export {
  bareToolName,
  boundLedger,
  fileStateEntriesOf,
  fileStateOfSteps,
  fileStateText,
  foldFileState,
  memoryFileState,
} from './journal/index.ts';
export {
  DEFAULT_COMPACTION,
  estimateTokens,
  planCompaction,
  SUMMARY_SYSTEM,
  summaryMessages,
  summaryRequestText,
  turnTokens,
} from './compaction/index.ts';
export type { CompactionPlan, CompactionPolicy } from './compaction/index.ts';
// Round two's context budget (A5.47): masking, the recitation trailer, the summary's file-state section.
export {
  contextShapePort,
  DEFAULT_MASK,
  FILE_SECTION_HEADER,
  fileSectionText,
  fileTouches,
  isFailureValue,
  ledgerTouches,
  maskMessages,
  MASK_STUB_PREFIX,
  recitationText,
  recitationTrailer,
  withFileSection,
} from './compaction/index.ts';
export type { CompactNowResult, FileSectionSource } from './loop/prepare.ts';
export type { FileTouch, MaskPolicy, RecitationSources } from './compaction/index.ts';
export { buildStartingContext, combineSections } from './loop/context.ts';
export type {
  BuiltContext,
  ContextKind,
  ContextSection,
  StartingContext,
  StartingContextItem,
} from './loop/context.ts';
export { CUT_OFF_OUTCOME } from './loop/history.ts';
export { newWatch, ROLLING_EVERY, ROLLING_WINDOW } from './loop/watch.ts';
export type { SessionWatch } from './loop/watch.ts';
export {
  admitFrontier,
  CROSS_MODULE_FOLDERS,
  escalate,
  FRONTIER_SESSION_CAP,
  globMatches,
  requestTier,
  routeTask,
} from './loop/tiers.ts';
export type {
  EscalationDecision,
  EscalationState,
  FrontierAdmission,
  FrontierUse,
  TaskKind,
  TaskSignals,
  TierRequestDecision,
} from './loop/tiers.ts';
export { inProcessToolHost } from './tool-host.ts';
export type { AgentRuntime, NewSession, NewSubagent, RuntimeOptions } from './runtime.ts';
export {
  CHAT_PROFILE,
  CODE_PROFILE,
  familyFor,
  GENERIC_FAMILY,
  MODEL_FAMILIES,
  PROFILES,
  wordingFor,
} from './profiles/index.ts';
export type { EditFormat, ModelFamilyProfile, SurfaceProfile } from './profiles/index.ts';

// ── planning, /init, the repo map, tripwires, invariants, known unknowns (CC13: A2.24–A2.29) ──────────────────────
export * from './planning/index.ts';
export * from './repo-map/index.ts';
export { toolHostSource } from './repo-map/tool-host-source.ts';
export * from './init/index.ts';
// Batched questions with labelled assumptions (A2b.12, lane cc29).
export {
  ASK_LATER,
  ASK_LATER_DESCRIPTION,
  MAX_QUESTIONS_PER_BATCH,
  QUESTIONS_FOLDER,
  QUESTION_RULES,
  answerQuestion,
  appendQuestion,
  createQuestionToolSet,
  dismissQuestion,
  followUpTitle,
  makeQuestion,
  openQuestions,
  startBatch,
  withFollowUp,
} from './questions/index.ts';
export type { Answered, QuestionInput, QuestionReceipt, QuestionRules, QuestionSink } from './questions/index.ts';
export {
  MAX_PATTERN_LENGTH,
  atStepBoundary,
  tripwireFires,
  tripwireNotice,
  validateTripwire,
} from './tripwires/index.ts';
export type { BoundaryCall, BoundaryResult } from './tripwires/index.ts';
export {
  InvariantRegistry,
  accept as acceptInvariant,
  checkContent,
  checkFor,
  forbiddenPathsOf,
  gateChecks,
  proposeFromIncident,
} from './invariants/index.ts';
export type { GateCheck, Invariant, InvariantRule, Violation } from './invariants/index.ts';
export {
  MAX_UNTESTED_ITEMS,
  buildKnownUnknowns,
  emitKnownUnknowns,
  knownUnknownsSummary,
  verificationOf,
} from './done/index.ts';
export type {
  KnownUnknownItem,
  KnownUnknownKind,
  KnownUnknownsPartShape,
  MachineProbe,
  TaskVerification,
  TaskVerifiedBy,
  VerifierReport,
} from './done/index.ts';
export { changedSomething, endOfTask, finishCalled, verifierReport } from './done/turn-end.ts';
export { RUN_TESTS, testJobsInTurn, testJobVerifier } from './done/tests-verifier.ts';
export { boundaryNotices } from './tripwires/boundary.ts';
export type { BoundaryCache } from './tripwires/boundary.ts';
export { blocking, fileViolations, preEditViolations, violationMessage } from './invariants/gate.ts';
// Tests-first mode (A5.10, lane cc79).
export {
  TESTS_FIRST_POLICY,
  checkIntegrity as checkTestsIntegrity,
  complete as completeTestsFirst,
  decide as decideTestsFirst,
  decideAction as decideTestsFirstAction,
  isTestPath,
  startTestsFirst,
  submitProof as submitTestsProof,
} from './modes/tests-first.ts';
export type {
  CardDecision as TestsCardDecision,
  TestRunResult,
  TestsFirstPhase,
  TestsFirstPolicy,
  TestsFirstRecord,
  Step as TestsFirstStep,
  Verdict as TestsFirstVerdict,
} from './modes/tests-first.ts';
// Round two, lane TESTS (A5.45): test protection, assertion flags and reproduction-first.
export {
  MIN_TRIED_LENGTH,
  REPRO_FIRST_HELD,
  REPRO_FIRST_POLICY,
  classifyTask,
  couldNotReproduce,
  decideReproAction,
  isOtherWork,
  leaveRepro,
  reproBrief,
  reproProof,
  startRepro,
  submitRepro,
  verifyFix,
} from './modes/repro-first.ts';
export type {
  QualityTaskKind,
  ReproFirstPolicy,
  ReproPhase,
  ReproProof,
  ReproRecord,
  ReproStep,
  ReproVerdict,
} from './modes/repro-first.ts';
export {
  createTestProtect,
  hostDeleted,
  hostExistedAtStart,
  hostExists,
  memoryCreatedTests,
  protectedChanges,
  protectedChangesMessage,
  protectedMessage,
  type CreatedTests,
  type FollowedTests,
  type ProtectedChange,
  type ProtectedFinding,
  type TestProtectDeps,
} from './guards/test-protect.ts';
export { assertionFlagLine, assertionFlags, isTautology, strengthOf, subjectOf } from './guards/assertion-diff.ts';
export {
  RUNNER_CONFIG_PATTERNS,
  RUNNER_GLOB_FILES,
  SPEC_PATHS,
  TEST_PATH_PATTERNS,
  changesCollection,
  comparablePath,
  isCodeFile,
  isMixedRunnerFile,
  isTestFile,
  protectedKind,
  runnerSettingsOf,
  runnerTestGlobs,
  writtenPathsOf,
  type ProtectedKind,
} from './guards/test-paths.ts';
// The operating rules for commands and machines every session starts with (HW.13).
export {
  OPERATING_RULES,
  OPERATING_RULES_LABEL,
  operatingRuleLine,
  operatingRulesText,
} from './policy/operating-rules.ts';
export type { OperatingRule } from './policy/operating-rules.ts';
// The working policy every session starts with (A4g.14, lane cc130).
export {
  DEFAULT_TEST_POLICY,
  isTestPolicy,
  policyRuleLine,
  TEST_POLICIES,
  TEST_STEPS,
  testSelection,
  WORKING_POLICY_RULES,
  workingPolicyLabel,
  workingPolicyName,
  workingPolicySection,
  workingPolicyText,
  QUALITY_POLICY_RULES,
  QUALITY_RULES_LABEL,
  QUALITY_RULES_MAX_CHARS,
  qualityPolicyRules,
  qualityPolicyText,
} from './policy/working-policy.ts';
export type {
  QualityPolicyRule,
  TestPolicy,
  TestSelection,
  TestStep,
  WorkingPolicyRule,
} from './policy/working-policy.ts';
