/**
 * Workflows (A4g.1–A4g.3, A4g.6): a script the agent or a person writes, using `agent()`, `parallel()`,
 * `pipeline()`, the four loops, `verify()` and `askHuman()`, run pass by pass in a sandbox (./driver.ts) by the
 * deterministic runner (./runner.ts), with every completed step cached (./cache.ts). The tier rules are ./tiers.ts;
 * the loop and need checks the host applies to what the sandbox asks for are ./needs.ts. No I/O here: the host
 * supplies the code host (a sandbox), the model, the checks, the person and the cache.
 *
 * A4g.11/A4g.12/A4g.5: a version's description checked against its script (./describe.ts), the diff a fork shows
 * (./diff.ts), placement policies the flows refer to (./placement.ts), chained calls and named outputs (`call()`,
 * `output()`), and the checking kits proven by the verifier's mutation testing (./kits.ts).
 */
export type {
  AgentNeed,
  CallNeed,
  CallStepResult,
  OutputNeed,
  OutputStepResult,
  AgentStepResult,
  AskNeed,
  AskStepResult,
  DriverInput,
  DriverOutput,
  LoopKind,
  LoopReport,
  LoopSegment,
  LoopStop,
  NeedKind,
  RefusalCode,
  RunStatus,
  StepPath,
  StepRecord,
  StepResult,
  VerifyNeed,
  VerifyStepResult,
  WaitNeed,
  WaitStepResult,
  WorkflowEvent,
  WorkflowNeed,
  WorkflowRefusal,
  WorkflowRun,
} from './types.ts';
export { LOOP_KINDS } from './types.ts';
export { BOOT_SOURCE, DRIVER_MARK, DRIVER_SOURCE, MAX_FOR_EACH_ITEMS, MAX_LOOP_ROUNDS } from './driver.ts';
export { MAX_PASS_BYTES, MAX_SCRIPT_BYTES, passProgram, readPassOutput } from './program.ts';
export type { PassProgram } from './program.ts';
export { checkLoops, OUTPUT_NAME, readLoopReports, readNeed, stepKey, WORKFLOW_NAME } from './needs.ts';
export type { LoopMaxes } from './needs.ts';
export { DEFAULT_FRONTIER_CAP, stepTier, TIER_OF_DIFFICULTY } from './tiers.ts';
export type { StepTier, TierPolicy } from './tiers.ts';
export { cacheMaterial, memoryStepCache, stableJson, stepCacheKey } from './cache.ts';
export type { StepCachePort } from './cache.ts';
export { onlySandboxes, runWorkflow } from './runner.ts';
export type { CodeHostKind, DeclaredChain, RunLimits, RunOptions, WorkflowCodeHost, WorkflowPorts } from './runner.ts';
export { checkDescription, EMPTY_HOW, OUTLINE_KINDS, runFlags, scriptOutline } from './describe.ts';
export type { DescriptionFlag, DescriptionFlagCode, HowItWorks, OutlineKind, ScriptOutline } from './describe.ts';
export { lineDiff } from './diff.ts';
export type { DiffLine, DiffOp, ScriptDiff } from './diff.ts';
export { machinesOf, MAX_PLACEMENT_RULES, PLACEMENT_JOB_KINDS, placeJob } from './placement.ts';
export type { PlacementDecision, PlacementJob, PlacementJobKind, PlacementPolicy, PlacementRule } from './placement.ts';
export {
  filesProgram,
  KIT_DIR,
  kitMutator,
  kitPath,
  kitProblem,
  kitVerdict,
  MAX_KIT_BYTES,
  MAX_KIT_FILES,
  MAX_PLANTED,
} from './kits.ts';
export type { KitFile, KitVerdict, PlantedMutant, WorkflowKit } from './kits.ts';
