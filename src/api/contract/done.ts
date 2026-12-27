/**
 * The definition of done and the verifier's report (A2b.3, A2b.4; DESIGN.md § Long-horizon › Additions 3, § Harness
 * ideas 2 and 3). A project declares how work is checked; the verifier runs those checks, plants mutants in changed
 * code when the task added tests, and reports a test that catches none as proving nothing. The runtime's shapes are
 * packages/agent-runtime/src/contract/done.ts; the verifier is lane cc30's. Contract only (W3 round 2, lane cc27).
 */
import type { Id, IsoTimestamp } from './common.ts';

export type DoneCheck =
  | { readonly kind: 'tests'; readonly id: Id; readonly command: string | null; readonly filter: string | null }
  | { readonly kind: 'build'; readonly id: Id; readonly command: string }
  | {
      readonly kind: 'preview';
      readonly id: Id;
      readonly path: string;
      readonly expectStatus: number;
      readonly screenshot: boolean;
    }
  | {
      readonly kind: 'command';
      readonly id: Id;
      readonly label: string;
      readonly command: string;
      readonly expectExit: number;
    }
  | { readonly kind: 'invariants'; readonly id: Id; readonly invariantIds: readonly Id[] };

export type DoneCheckKind = DoneCheck['kind'];

export interface DoneDefinition {
  readonly projectId: Id;
  readonly version: number;
  readonly checks: readonly DoneCheck[];
  /** Ids of the checks that must pass. */
  readonly required: readonly Id[];
  readonly mutation: { readonly enabled: boolean; readonly maxMutants: number; readonly timeoutMs: number };
  readonly source: 'person' | 'prover';
  readonly updatedAt: IsoTimestamp;
}

export type DoneCheckOutcome = 'passed' | 'failed' | 'skipped' | 'error';

export interface DoneCheckResult {
  readonly checkId: Id;
  readonly kind: DoneCheckKind;
  readonly outcome: DoneCheckOutcome;
  readonly detail: string | null;
  readonly durationMs: number | null;
}

export interface MutantResult {
  readonly id: Id;
  readonly path: string;
  readonly line: number;
  readonly operator: string;
  readonly caught: boolean;
  readonly caughtBy: string | null;
  readonly timedOut: boolean;
}

export interface MutationReport {
  readonly planted: number;
  readonly caught: number;
  readonly surviving: readonly MutantResult[];
  /** New tests that caught no mutant: they prove nothing. */
  readonly provesNothing: readonly string[];
  readonly skipped: { readonly reason: string } | null;
}

/** The verifier's verdict on one task, as the task's card and its known unknowns show it. */
export interface VerifierVerdict {
  readonly taskId: Id;
  readonly definitionVersion: number | null;
  readonly results: readonly DoneCheckResult[];
  readonly mutation: MutationReport | null;
  readonly agrees: boolean;
  readonly at: IsoTimestamp;
}
