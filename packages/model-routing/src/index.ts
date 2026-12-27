/**
 * @cuckcode/model-routing — tiers, roles, ordered chains, account pools and rollover decisions, as pure types and logic
 * with no I/O, for the app and AutoHUB's AI Manager. Types: ./types.ts (the contract). Logic: tiers (order,
 * escalation), catalogue (capabilities, prices, tiers), chains (walk, capability skip, hops, escalation), pools
 * (strict choice, no silent fallback, mis-billed check), rollover (what counts as spent, the move at a boundary) and
 * the ladder (one ordered list of model + effort entries, the Fast router over it, one-entry escalation: A2.39).
 */
export type {
  AccountKind,
  AccountRef,
  AccountStatus,
  BillingReason,
  CatalogueEntry,
  Capability,
  Chain,
  ChainEntry,
  FallbackTrigger,
  HopRecord,
  ModelPrice,
  Pool,
  PoolLevel,
  Role,
  RolloverDecision,
  RolloverReason,
  Tier,
  TierRequest,
  TierSource,
  VendorKind,
} from './types.ts';
export { ROLES, TIERS } from './types.ts';
export { effortKnob } from './effort.ts';
export type { EffortKnob } from './effort.ts';
export type { ChainEffort } from './types.ts';
export { compareTiers, nextStrongerTier, tierRank } from './tiers.ts';
export type { EscalationContext, FrontierEntry } from './tiers.ts';
export {
  catalogueOf,
  isSelfHosted,
  CACHE_WRITE_1H_FACTOR,
  costOf,
  DEFAULT_CATALOGUE,
  ANTHROPIC_PRICES,
  ANTHROPIC_LONG_PROMPT_PRICES,
  US_INFERENCE_FACTOR,
  FIREWORKS_PRICES,
  hasCapabilities,
  isListed,
  knownCatalogue,
  liveCatalogue,
  mergeCatalogue,
  publishedPrice,
  isServiceModel,
  servicePrice,
  setLiveCatalogue,
  UNPRICED_MODELS,
  usableCatalogue,
} from './catalogue.ts';
export type { Catalogue, LiveCatalogue, Usage } from './catalogue.ts';
export {
  chainFor,
  DEFAULT_CHAINS,
  defaultChains,
  dropOneTier,
  escalate,
  hop,
  PREFERRED_MODELS,
  ROLE_INTENTS,
  VENDOR_ORDER,
  vendorOfModel,
  walkChain,
} from './chains.ts';
export type { Candidate, ChainWalk, DefaultChainSource, RoleIntent, WalkOptions } from './chains.ts';
export { accountServes, chooseAccount, defaultOrder, effectiveStatus, isMisbilled } from './pools.ts';
export type { ChooseOptions, PoolChoice } from './pools.ts';
export {
  budgetSpent,
  classifySpent,
  decideRollover,
  DEFAULT_BILLING_LIMIT_SECONDS,
  DEFAULT_LIMIT_SECONDS,
} from './rollover.ts';
export type { BoundaryDecision, FailureEvidence, RolloverInput, SpentSignal } from './rollover.ts';
export type { DifficultyEstimate, DifficultySource, TaskDifficulty } from './difficulty.ts';
export { TASK_DIFFICULTIES } from './difficulty.ts';
export type { FrontierBudget, FrontierRequest } from './requests.ts';
export {
  assignmentAt,
  DEFAULT_LADDER,
  entryOpen,
  firstEntryAtTier,
  LADDER_EFFORTS,
  LADDER_FAILURES,
  LADDER_LIMITS,
  ROUTING_MODES,
  tierOfEntry,
  validateLadder,
  ladderOrderNotes,
} from './ladder.ts';
export type {
  AssignmentSource,
  Ladder,
  LadderAssignment,
  LadderEffort,
  LadderEntry,
  LadderFailure,
  LadderGate,
  LadderProblem,
  RoutingMode,
} from './ladder.ts';
export { assignEntry, parseRouterAnswer, ROUTER_TASK_CHARS, routerModelFor, routerPrompt } from './ladder-router.ts';
export type { AssignInput, RouterAnswer, RouterPrompt, RouterTask } from './ladder-router.ts';
export {
  climbLadder,
  explainAssignment,
  failureWords,
  parseReview,
  reviewEntryFor,
  reviewPrompt,
} from './ladder-climb.ts';
export type { ClimbDecision, ReviewedChange } from './ladder-climb.ts';
export {
  learnedAssignEntry,
  learnedStart,
  learnRates,
  LEARNED_START,
  rateOf,
  ROUTING_OUTCOMES,
  subjectOf,
  taskVerdict,
  withoutHeld,
} from './learned.ts';
export type {
  LearnedAssignInput,
  LearnedCell,
  LearnedRate,
  LearnedRoutes,
  LearnedStart,
  LearnedStartOptions,
  RoutingObservation,
  RoutingOutcome,
} from './learned.ts';
export {
  DECISION_CONTEXT_CHARS,
  DECISION_QUESTION_ID,
  DecisionError,
  decisionBody,
  decisionPortFor,
  decisionProviderOf,
  isDecisionModel,
  decisionUrl,
  parseDecision,
  wireDecisionPort,
} from './decision.ts';
export type {
  DecisionChoice,
  DecisionFetch,
  DecisionPort,
  DecisionProvider,
  DecisionRequest,
  DecisionResult,
  WireOptions,
} from './decision.ts';
export {
  CHAT_DECISION_MAX_TOKENS,
  chatDecisionBody,
  chatDecisionPort,
  chatDecisionPrompt,
  choiceProbability,
  parseChatDecision,
  UNSURE_CHOICE,
} from './decision-chat.ts';
export type { ChatDecisionOptions } from './decision-chat.ts';
export { DECISION_CONFIDENCE_DEFAULT, decisionRouterAnswer, ROUTER_DEADLINE_MS } from './decision-router.ts';
export type { DecisionRouterAnswer } from './decision-router.ts';
