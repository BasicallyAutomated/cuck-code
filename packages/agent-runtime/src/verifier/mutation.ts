/**
 * Mutation testing in the verifier (A2b.4, § Harness ideas 3): when a task added tests, mutants are planted in the
 * code it changed, one at a time, and the new tests run against each. A test file that catches no mutant passes
 * whether the code is right or wrong: it is reported as proving nothing, and the task is not done.
 *
 * The verifier checks itself as it goes, so a broken mutator or workspace cannot pass a task:
 *  - the new tests must pass on the unmutated code first (a red baseline makes every mutant look caught);
 *  - every planted mutant is read back from the tree before the tests run (a write that did not land would make a
 *    good test look like it proves nothing);
 *  - planting nothing while there is changed code and new tests is a failure, not a pass ("mutate the mutator");
 *  - the original is always written back, and read back again, before the next mutant or the next check.
 *
 * Round two (lane HYGIENE, A5.49; switch `mutationFeedback`): with `feedback` on, every mutant that SURVIVED (no new
 * test failed on it, and its run did not time out) is fed back to the test writer: the file and line, the operator,
 * and the line as it is and as the mutant had it, with "add a test that fails on this change". Surviving mutants
 * then stop the task, like a test that proves nothing. Off (the default), the outcome is exactly as before.
 *
 * An EQUIVALENT mutant (a change no test can tell apart: a log text, an unreachable bound) would block every run, so
 * the agent may dismiss one by marking its line, or the line above it, with a comment `mutation-equivalent: <why>`.
 * A dismissed survivor no longer blocks; it is listed with its reason in `dismissed`, so the dismissals can be counted
 * and read (the benchmark counts them), never silently dropped.
 */
import type { MutantResult, MutationReport } from '../contract/done.ts';
import { mutableCode, textMutator, type MutationSource } from './mutants.ts';
import type { DoneTask, DoneVerifierDeps } from './types.ts';

export interface MutationSettings {
  readonly maxMutants: number;
  readonly timeoutMs: number;
  /** Feed surviving mutants back to the test writer, and let them stop the task (switch `mutationFeedback`). */
  readonly feedback?: boolean;
}

/** Why mutation testing refuses to agree, beside the report (null when it has nothing against the task). */
export interface MutationOutcome {
  readonly report: MutationReport;
  readonly blocking: string | null;
  /** With `feedback` on: one line per surviving mutant, as the test writer is told it (dismissed ones excluded). */
  readonly feedback?: readonly string[];
  /** With `feedback` on: the survivors the agent marked equivalent, each with its stated reason. */
  readonly dismissed?: readonly string[];
}

/** What a surviving mutant changed: the line as it is and as the mutant had it. */
export interface SurvivorChange {
  readonly path: string;
  readonly line: number;
  readonly operator: string;
  readonly before: string;
  readonly after: string;
}

const MAX_SURVIVORS_SHOWN = 10;
const clip = (text: string): string => {
  const trimmed = text.trim();
  return trimmed.length > 160 ? `${trimmed.slice(0, 157)}...` : trimmed;
};

/** One surviving mutant as the test writer is told it. */
export const survivorLine = (change: SurvivorChange): string =>
  `${change.path}:${String(change.line)} (${change.operator}): \`${clip(change.before)}\` → \`${clip(change.after)}\` passed every new test; add a test that fails on this change`;

/** The reason a line (or the line above it) gives for its mutant being equivalent, or null. */
const EQUIVALENT = /mutation-equivalent:\s*(\S.*?)\s*(\*\/|-->)?\s*$/;
export function equivalentReason(lines: readonly string[], line: number): string | null {
  for (const at of [line - 1, line - 2]) {
    const reason = EQUIVALENT.exec(lines[at] ?? '')?.[1];
    if (reason !== undefined && reason.length >= 3) return reason;
  }
  return null;
}

/** Why the task does not pass while mutants survive (null when none did). */
export function survivorsBlocking(changes: readonly SurvivorChange[], planted: number): string | null {
  if (changes.length === 0) return null;
  const shown = changes.slice(0, MAX_SURVIVORS_SHOWN).map((change) => `  - ${survivorLine(change)}`);
  const more = changes.length - MAX_SURVIVORS_SHOWN;
  return [
    `${String(changes.length)} of ${String(planted)} planted mutants survived the new tests; each is a change to the code that no test notices:`,
    ...shown,
    ...(more > 0 ? [`  - and ${String(more)} more`] : []),
    'If no test can tell a change apart (an equivalent mutant), mark its line with a comment `mutation-equivalent: <why>` instead.',
  ].join('\n');
}

const skipped = (reason: string, blocking: string | null = null): MutationOutcome => ({
  report: { planted: 0, caught: 0, surviving: [], provesNothing: [], skipped: { reason } },
  blocking,
});

export async function runMutation(
  task: DoneTask,
  settings: MutationSettings,
  deps: Pick<DoneVerifierDeps, 'commands' | 'workspace' | 'mutator'>,
  signal: AbortSignal,
): Promise<MutationOutcome> {
  const tests = [...new Set(task.addedTests)];
  if (tests.length === 0) return skipped('the task added no tests');
  const code = mutableCode(task.changedPaths);
  if (code.length === 0) return skipped('the task changed no code to plant mutants in');
  const workspace = deps.workspace;
  if (workspace === null) {
    return skipped('no workspace to plant mutants in', 'mutation testing could not run: no workspace');
  }
  const run = (file: string, label: string) =>
    deps.commands.run({
      task,
      command: null,
      files: [file],
      expectExit: 0,
      label,
      timeoutMs: settings.timeoutMs,
      signal,
    });

  // The baseline: every new test passes on the code as it is.
  const red: string[] = [];
  for (const file of tests) {
    if ((await run(file, `baseline ${file}`)).status !== 'passed') red.push(file);
  }
  if (red.length > 0) {
    const reason = `the new tests fail on the unmutated code: ${red.join(', ')}`;
    return skipped(reason, reason);
  }

  const sources: MutationSource[] = [];
  for (const path of code) {
    const content = await workspace.read(path, signal);
    if (content !== null) sources.push({ path, content, lines: task.changedLines?.[path] ?? null });
  }
  const mutants = (deps.mutator ?? textMutator)(sources, settings.maxMutants);
  if (mutants.length === 0) {
    const reason = 'no mutant could be planted in the changed code, so the new tests are unproven';
    return skipped(reason, reason);
  }

  const original = new Map(sources.map((source) => [source.path, source.content]));
  const caughtBy = new Map<string, Set<string>>(tests.map((file) => [file, new Set<string>()]));
  const results: MutantResult[] = [];
  const changes = new Map<string, SurvivorChange>();
  for (const mutant of mutants) {
    const before = original.get(mutant.path);
    if (before === undefined || before === mutant.content) continue;
    let result: MutantResult;
    try {
      await workspace.write(mutant.path, mutant.content, signal);
      if ((await workspace.read(mutant.path, signal)) !== mutant.content) {
        throw new Error(`the mutant in ${mutant.path} did not land in the tree`);
      }
      let catcher: string | null = null;
      let timedOut = false;
      for (const file of tests) {
        const outcome = await run(file, `mutant ${mutant.id} ${file}`);
        if (outcome.status === 'timed_out') timedOut = true;
        else if (outcome.status === 'failed') {
          caughtBy.get(file)?.add(mutant.id);
          catcher ??= file;
        }
      }
      result = {
        id: mutant.id,
        path: mutant.path,
        line: mutant.line,
        operator: mutant.operator,
        caught: catcher !== null,
        caughtBy: catcher,
        timedOut: catcher === null && timedOut,
      };
    } finally {
      await workspace.write(mutant.path, before, signal);
    }
    if ((await workspace.read(mutant.path, signal)) !== before) {
      throw new Error(`could not put ${mutant.path} back after mutant ${mutant.id}`);
    }
    results.push(result);
    if (settings.feedback === true && !result.caught && !result.timedOut) {
      changes.set(mutant.id, {
        path: mutant.path,
        line: mutant.line,
        operator: mutant.operator,
        before: before.split('\n')[mutant.line - 1] ?? '',
        after: mutant.content.split('\n')[mutant.line - 1] ?? '',
      });
    }
  }
  if (results.length === 0) {
    const reason = 'every planted mutant was identical to the code, so the new tests are unproven';
    return skipped(reason, reason);
  }
  const provesNothing = tests.filter((file) => (caughtBy.get(file)?.size ?? 0) === 0);
  const report: MutationReport = {
    planted: results.length,
    caught: results.filter((result) => result.caught).length,
    surviving: results.filter((result) => !result.caught),
    provesNothing,
    skipped: null,
  };
  const nothing =
    provesNothing.length === 0
      ? null
      : `${provesNothing.join(', ')} caught none of ${String(results.length)} planted mutants: ${provesNothing.length === 1 ? 'it proves' : 'they prove'} nothing`;
  if (settings.feedback !== true) return { report, blocking: nothing };
  const survived: SurvivorChange[] = [];
  const dismissed: string[] = [];
  for (const change of changes.values()) {
    const reason = equivalentReason((original.get(change.path) ?? '').split('\n'), change.line);
    if (reason === null) survived.push(change);
    else dismissed.push(`${change.path}:${String(change.line)} (${change.operator}): equivalent: ${reason}`);
  }
  const fed = survivorsBlocking(survived, results.length);
  return {
    report,
    blocking: nothing === null ? fed : fed === null ? nothing : `${nothing}\n${fed}`,
    feedback: survived.map(survivorLine),
    dismissed,
  };
}
