/**
 * The definition-of-done verifier (A2b.3) with mutation testing (A2b.4). Prose: docs/architecture/agent-runtime.md
 * § The definition-of-done verifier.
 *
 *   ./types.ts      the ports a host gives it (commands, the workspace, a preview probe, the definition, invariants)
 *   ./checks.ts     one check of a definition: tests, build, preview, command, invariants; round two's quality checks
 *   ./mutants.ts    planting mutants in changed code (the operators, deterministic)
 *   ./mutation.ts   running the new tests against each mutant; "proves nothing"
 *   ./verifier.ts   verify, the close gate, the harness verifier and the Stop-hook verdict
 */
export type {
  DoneCommandOutcome,
  DoneCommandPort,
  DoneCommandRequest,
  DoneTask,
  DoneVerifierDeps,
  PreviewProbe,
  VerifierWorkspace,
} from './types.ts';
export { QUALITY_CHECKS, runDoneCheck, runQualityCheck } from './checks.ts';
export { mutableCode, OPERATORS, textMutator, type Mutant, type MutationSource, type Mutator } from './mutants.ts';
export { runMutation, type MutationOutcome, type MutationSettings } from './mutation.ts';
export {
  closeTask,
  createDoneVerifier,
  doneStopVerdict,
  harnessVerifier,
  returnMessage,
  type CloseOutcome,
  type DoneVerdict,
  type DoneVerifier,
  type DoneVerifierOptions,
} from './verifier.ts';
