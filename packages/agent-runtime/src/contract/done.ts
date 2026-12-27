/**
 * The definition of done (A2b.3) and mutation testing in the verifier (A2b.4), DESIGN.md § Long-horizon › Additions 3
 * ("each project declares how work is checked: tests, build, a preview, a custom command. The agent may not call a
 * task done until a separate verifier subagent has run those checks and agrees") and § Harness ideas 2 and 3 (the
 * invariants registry; "a test that passes either way is reported as proving nothing"). Contract only: the verifier's
 * checks are lane cc30's. `VerifierReport` itself is A2.29's (`../done/index.ts`, read here, never edited):
 * `VerifierReportWithDone` is that report plus what this contract adds, so an A2.29 report is still one.
 */
import type { VerifierReport } from '../done/index.ts';

/** One check of a definition of done. Commands run where the session's commands run (the sandbox, the lease). */
export type DoneCheck =
  | {
      readonly kind: 'tests';
      readonly id: string;
      /** The project's test command; null = the tool host's own detection (`test.run`). */
      readonly command: string | null;
      readonly filter: string | null;
    }
  | { readonly kind: 'build'; readonly id: string; readonly command: string }
  | {
      readonly kind: 'preview';
      readonly id: string;
      /** The path the preview must answer (`/`), and the HTTP status it must give. */
      readonly path: string;
      readonly expectStatus: number;
      /** Take a screenshot for the verifier to look at (A2c.2). */
      readonly screenshot: boolean;
    }
  | {
      readonly kind: 'command';
      readonly id: string;
      readonly label: string;
      readonly command: string;
      /** The exit code that passes (0 unless said). */
      readonly expectExit: number;
    }
  | {
      readonly kind: 'invariants';
      readonly id: string;
      /** The invariants registry's ids to run; empty = every invariant of the project. */
      readonly invariantIds: readonly string[];
    };

export type DoneCheckKind = DoneCheck['kind'];

export const DONE_CHECK_KINDS = [
  'tests',
  'build',
  'preview',
  'command',
  'invariants',
] as const satisfies readonly DoneCheckKind[];

/** A project's (or a harness's) definition of done: every `required` check must pass. */
export interface DoneDefinition {
  readonly projectId: string;
  readonly version: number;
  readonly checks: readonly DoneCheck[];
  /** Ids of the checks that must pass; the others are reported but do not block. */
  readonly required: readonly string[];
  /** Plant mutants in changed code when the task added tests (A2b.4). */
  readonly mutation: { readonly enabled: boolean; readonly maxMutants: number; readonly timeoutMs: number };
  /** How the definition came to be: written by a person, or drawn by the build prover from what really works. */
  readonly source: 'person' | 'prover';
  readonly updatedAt: number;
}

export type DoneCheckOutcome = 'passed' | 'failed' | 'skipped' | 'error';

export interface DoneCheckResult {
  readonly checkId: string;
  readonly kind: DoneCheckKind;
  readonly outcome: DoneCheckOutcome;
  /** One line (server text): what failed, why it was skipped. */
  readonly detail: string | null;
  readonly durationMs: number | null;
}

/** One planted bug: where, what was changed, and whether the task's new tests caught it. */
export interface MutantResult {
  readonly id: string;
  readonly path: string;
  readonly line: number;
  /** The mutation operator (`flip-comparison`, `drop-call`, `constant-change`, …). */
  readonly operator: string;
  readonly caught: boolean;
  /** The test that caught it; null when it survived (or the run timed out). */
  readonly caughtBy: string | null;
  readonly timedOut: boolean;
}

/** Mutation testing's answer for a task (A2b.4). */
export interface MutationReport {
  readonly planted: number;
  readonly caught: number;
  readonly surviving: readonly MutantResult[];
  /**
   * Tests the task added that caught NO mutant: they pass whether the code is right or wrong, so they prove nothing.
   * The known unknowns list each of them.
   */
  readonly provesNothing: readonly string[];
  readonly skipped: { readonly reason: string } | null;
}

/** A verifier's report under a definition of done: A2.29's report plus the checks and mutation results. */
export interface VerifierReportWithDone extends VerifierReport {
  readonly definitionVersion: number | null;
  readonly results: readonly DoneCheckResult[];
  readonly mutation: MutationReport | null;
  /** The verifier agrees the task is done: every required check passed and no mutant survived unexplained. */
  readonly agrees: boolean;
}

/** Whether a set of results passes a definition (every required check `passed`). */
export function donePasses(definition: DoneDefinition, results: readonly DoneCheckResult[]): boolean {
  return definition.required.every((id) =>
    results.some((result) => result.checkId === id && result.outcome === 'passed'),
  );
}
