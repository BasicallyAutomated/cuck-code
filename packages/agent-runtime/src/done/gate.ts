/**
 * The done gate (round two, rank 1; docs/architecture/quality-gate.md): "done" is a verdict, not a claim. When a turn
 * that changed files ends, the verifier is asked, and a change whose checks are red is SENT BACK with what failed
 * (switch `stopGate`). The loop bounds it (`MAX_QUALITY_RETURNS`, ../quality/ports.ts): past the cap the turn ends
 * `not done: <check>`, never as a success. `finish_task` asks the same question (../tools/planning/index.ts).
 *
 * Who judges, in order:
 *  1. the host's close gate, when it attached one to its harness verifier (`withCloseGate`): the definition of done's
 *     `closeTask` (../verifier/verifier.ts), its required checks and its mutation testing. A server attaches it while
 *     the project's `stopGate` switch is on (server/features/sessions/session-verifier.ts), so `finish_task`, which
 *     cannot see the switches, closes only then;
 *  2. otherwise the runtime's own report (./turn-end.ts › verifierReport): the host's report, or the tests the turn ran
 *     (`TESTS`), with the project's invariants over the changed files.
 *
 * Only a check that RAN and is red sends the turn back (the model can fix it). One that could not run (a runner
 * error, a timeout, a skipped required check, a red that was already there before the change: ../verifier/verifier.ts
 * › ALREADY_RED) never does: the known unknowns say it did not run (`unverified`).
 *
 * A red turn is not always sent back. It ENDS at once as not done, never as done, when the model:
 *  - stopped to ask the person something (its last words are a question): the question reaches the person, and
 *    nobody pushes the model past an instruction to check in first;
 *  - said why a check cannot pass in this task (a line `Cannot pass: <why>`): it is taken at its word, and the turn
 *    says which check is red and why, instead of running the same checks up to the cap.
 *
 * Returns are counted per turn with `finish_task`'s red answers (./judged.ts), and an unchanged tree (the same files
 * at the same etags, no tool step since) is never verified twice in a row: the last judgement is reused.
 *
 * Nothing to judge (no verifier, no test the turn ran, no invariant) passes: the known unknowns then say so.
 */
import type { VerifierReportWithDone } from '../contract/done.ts';
import type { Harness, VerifierRequest } from '../planning/harness.ts';
import type { RuntimePorts, ToolHostPort } from '../ports.ts';
import { MAX_QUALITY_RETURNS, PASS, type StopGatePort } from '../quality/ports.ts';
import type { AgentSession, Step } from '../types.ts';
import { MUTATION_RED, type CloseOutcome } from '../verifier/verifier.ts';
import type { VerifierReport } from './index.ts';
import { finishReturnsOf, judgedAtTree, rememberJudged, rememberTree, treeKey } from './judged.ts';
import { verifierReport } from './turn-end.ts';

/** A host's close gate: the task closed or returned, null when there is nothing to judge. */
export type CloseGate = (request: VerifierRequest) => Promise<CloseOutcome | null>;

type HarnessVerifier = NonNullable<Harness['verifier']>;

const closeGates = new WeakMap<HarnessVerifier, CloseGate>();

/**
 * Marks `verifier` (a harness verifier) as one whose host CLOSES tasks through `close`: the done gate and
 * `finish_task` then return a task the definition of done does not agree with. Answers `verifier` itself.
 */
export function withCloseGate<F extends HarnessVerifier>(verifier: F, close: CloseGate): F {
  closeGates.set(verifier, close);
  return verifier;
}

export function closeGateOf(verifier: HarnessVerifier | null | undefined): CloseGate | null {
  return verifier == null ? null : (closeGates.get(verifier) ?? null);
}

/**
 * The verdict on one change. `returned`: a check RAN and is red, which the model can fix. `unverified`: what keeps
 * it from done could not run (a runner error, a timeout, a skipped required check, a definition naming a check it
 * does not have): sending the model back would waste its returns on something it cannot fix, so the change passes
 * the gate and the known unknowns say plainly what did not run. Never "verified" either way.
 */
export type DoneJudgement =
  | { readonly state: 'done'; readonly report: VerifierReport }
  | {
      readonly state: 'returned';
      readonly report: VerifierReport;
      /** What is red, one line each. */
      readonly reasons: readonly string[];
      /** The definition of done's version it ran under, when there is one. */
      readonly version: number | null;
    }
  | { readonly state: 'unverified'; readonly report: VerifierReport; readonly reasons: readonly string[] };

const isWithDone = (report: VerifierReport): report is VerifierReportWithDone =>
  typeof (report as Partial<VerifierReportWithDone>).agrees === 'boolean';

const mutationRed = (report: VerifierReportWithDone): boolean =>
  (report.mutation?.provesNothing.length ?? 0) > 0 || MUTATION_RED.test(report.mutation?.skipped?.reason ?? '');

/**
 * Splits why a change is not done into what the model can fix (a check that ran and failed; mutation testing's
 * verdict on its new tests) and what could not run. `reasons` are the verifier's own (closeTask's), when it gave
 * them: only those are required; without them every failed check counts.
 */
export function splitReasons(
  report: VerifierReport,
  reasons: readonly string[] | null,
  sorted?: { readonly red?: readonly string[]; readonly unrun?: readonly string[] },
): { readonly red: readonly string[]; readonly unrun: readonly string[] } {
  // The verifier sorted its own reasons as it found them (../verifier/verifier.ts): nothing to read from the text.
  if (sorted?.red !== undefined && sorted.unrun !== undefined) {
    if (sorted.red.length > 0 || sorted.unrun.length > 0) return { red: sorted.red, unrun: sorted.unrun };
    return { red: [], unrun: isWithDone(report) && !report.agrees ? ['the verifier does not agree'] : [] };
  }
  if (!isWithDone(report)) {
    return {
      red: report.checksRun.filter((check) => !check.ok).map((check) => `${check.name} failed`),
      unrun: [],
    };
  }
  if (report.agrees) return { red: [], unrun: [] };
  const failed = report.results.filter((result) => result.outcome === 'failed');
  const line = (result: (typeof failed)[number]): string =>
    `done ${result.kind} "${result.checkId}" failed${result.detail === null ? '' : `: ${result.detail}`}`;
  if (reasons === null) {
    const red = failed.map(line);
    if (mutationRed(report)) red.push('mutation testing: the new tests do not catch planted bugs');
    const unrun = report.results
      .filter((result) => result.outcome === 'error' || result.outcome === 'skipped')
      .map((result) => `done ${result.kind} "${result.checkId}" ${result.outcome}`);
    return { red, unrun: red.length === 0 && unrun.length === 0 ? ['the verifier does not agree'] : unrun };
  }
  const red: string[] = [];
  const unrun: string[] = [];
  for (const reason of reasons) {
    const isRed =
      failed.some((result) => reason.startsWith(`done ${result.kind} "${result.checkId}" failed`)) ||
      MUTATION_RED.test(reason);
    (isRed ? red : unrun).push(reason);
  }
  return { red, unrun };
}

export interface JudgeInput {
  readonly ports: RuntimePorts;
  readonly harness: Harness;
  readonly session: AgentSession;
  /** The turn's steps (the tests it ran), when the caller has them. */
  readonly steps?: readonly Step[];
  readonly changedPaths: readonly string[];
  readonly signal: AbortSignal;
}

function judged(
  report: VerifierReport,
  reasons: readonly string[] | null,
  sorted?: { readonly red?: readonly string[]; readonly unrun?: readonly string[] },
): DoneJudgement {
  const { red, unrun } = splitReasons(report, reasons, sorted);
  if (red.length > 0)
    return { state: 'returned', report, reasons: red, version: isWithDone(report) ? report.definitionVersion : null };
  if (unrun.length > 0) return { state: 'unverified', report, reasons: unrun };
  return { state: 'done', report };
}

/** Judges one change; null when there is nothing to judge it by. */
export async function judgeDone(input: JudgeInput): Promise<DoneJudgement | null> {
  const close = closeGateOf(input.harness.verifier);
  if (close !== null) {
    const outcome = await close({ session: input.session, changedPaths: input.changedPaths, signal: input.signal });
    if (outcome === null) return null;
    return outcome.state === 'done'
      ? { state: 'done', report: outcome.verdict.report }
      : judged(outcome.verdict.report, outcome.verdict.reasons, outcome.verdict);
  }
  const report = await verifierReport(input);
  return report === null ? null : judged(report, null);
}

const LONGEST_CHECK = 160;
const MAX_REASONS = 12;

/** The check named in `not done: <check>` when the cap is reached. */
export function checkLine(reasons: readonly string[]): string {
  const first = reasons[0] ?? 'the definition of done';
  const more = reasons.length > 1 ? ` (and ${String(reasons.length - 1)} more)` : '';
  const line = `${first}${more}`;
  return line.length > LONGEST_CHECK ? `${line.slice(0, LONGEST_CHECK - 1)}…` : line;
}

/** The line a model ends with to say a red check cannot pass in this task (`Cannot pass: <why>`). */
export const CANNOT_PASS = /^\s*[-*>]?\s*\**cannot pass\**\s*:\s*(.+)$/im;

/** Why the model says a check cannot pass, or null. */
export function cannotPassReason(text: string): string | null {
  const found = CANNOT_PASS.exec(text);
  const why = found?.[1]?.trim() ?? '';
  return why === '' ? null : why.slice(0, LONGEST_CHECK);
}

/** The model stopped to ask the person: its last line is a question. */
export function asksThePerson(text: string): boolean {
  const lines = text
    .trim()
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('```'));
  const last = lines.at(-1) ?? '';
  return /\?[\s"'’”)*_`]*$/.test(last);
}

/** What the model is told when the gate sends its turn back. */
export function sentBackMessage(judged: Extract<DoneJudgement, { state: 'returned' }>, returns: number): string {
  const shown = judged.reasons.slice(0, MAX_REASONS).map((reason) => `- ${reason}`);
  const hidden = judged.reasons.length - shown.length;
  const under = judged.version === null ? '' : ` (definition of done v${String(judged.version)})`;
  return [
    `Not done yet: the checks of this change are red${under}.`,
    ...shown,
    ...(hidden > 0 ? [`- and ${String(hidden)} more`] : []),
    `Fix them, then end your turn again (sent back ${String(returns + 1)} of ${String(MAX_QUALITY_RETURNS)}; past ` +
      'that the turn ends not done).',
    'If one cannot pass for a reason outside this task, end your turn with a line "Cannot pass: <why>": it then ends ' +
      'at once as not done, with your reason. If you need the person to decide something first, ask them (your last ' +
      'words a question, or ask_user): the turn then stops as not done with your question.',
  ].join('\n');
}

/** The halt's check line: the first red check, and what the model said or asked. */
function haltLine(reasons: readonly string[], why: string): string {
  return checkLine([`${reasons[0] ?? 'the definition of done'} (${why})`, ...reasons.slice(1)]);
}

/** What the gate keeps per tree: the judgement, and how many tool steps the turn had taken then. */
interface AtTree {
  readonly toolSteps: number;
  readonly judgement: DoneJudgement | null;
}

const isAtTree = (value: unknown): value is AtTree =>
  typeof value === 'object' && value !== null && typeof (value as Partial<AtTree>).toolSteps === 'number';

/**
 * Judges one change, reusing the session's last judgement when the tree is the same and no tool step ran since
 * (`toolSteps`: how many the turn has taken when this judgement stands). `finish_task` and the stop gate share it.
 */
export async function judgeOnce(input: JudgeInput & { readonly toolSteps: number }): Promise<DoneJudgement | null> {
  const owner = ownerOf(input.harness);
  const key = await treeKey(input.ports.toolHost, input.changedPaths, input.signal);
  const reused = judgedAtTree(owner, input.session.id, key);
  if (isAtTree(reused) && reused.toolSteps === input.toolSteps) return reused.judgement;
  const judgement = await judgeDone(input);
  rememberTree(owner, input.session.id, key, { toolSteps: input.toolSteps, judgement } satisfies AtTree);
  return judgement;
}

/** Whose judgements and returns these are: the harness's verifier (else the harness itself). */
export const ownerOf = (harness: Harness): object => harness.verifier ?? harness;

const toolStepsOf = (steps: readonly Step[]): number => steps.filter((step) => step.kind === 'tool').length;

/** The done gate as a stop gate (switch `stopGate`). */
export function doneStopGate(): StopGatePort {
  return {
    id: 'done',
    switch: 'stopGate',
    async atStop(input) {
      if (input.changedPaths.length === 0 || input.harness === undefined) return PASS;
      const verdict = await judgeOnce({
        ports: input.ports,
        harness: input.harness,
        session: input.session,
        steps: input.steps,
        changedPaths: input.changedPaths,
        signal: input.signal,
        toolSteps: toolStepsOf(input.steps),
      });
      if (verdict === null) return PASS;
      // Passed (or nothing it could fix): the turn ends next, and its known unknowns read this report (what did not
      // run is listed there) rather than verifying again.
      if (verdict.state !== 'returned') {
        rememberJudged(input.steps, input.changedPaths, verdict.report);
        return PASS;
      }
      const why = cannotPassReason(input.lastText);
      if (why !== null || asksThePerson(input.lastText)) {
        rememberJudged(input.steps, input.changedPaths, verdict.report);
        return {
          verdict: 'halt',
          check: haltLine(verdict.reasons, why === null ? 'stopped to ask the person' : `cannot pass: ${why}`),
        };
      }
      const returns = input.returns + finishReturnsOf(ownerOf(input.harness), input.turnId);
      if (returns >= MAX_QUALITY_RETURNS) {
        rememberJudged(input.steps, input.changedPaths, verdict.report);
        return { verdict: 'halt', check: checkLine(verdict.reasons) };
      }
      return { verdict: 'return', check: checkLine(verdict.reasons), message: sentBackMessage(verdict, returns) };
    },
  };
}

/** The runtime's done gate. */
export const doneGate: StopGatePort = /* @__PURE__ */ doneStopGate();

const UNCHANGED = new Set(['unmodified', 'ignored']);

/**
 * The files the working tree changed (`git status`: staged, unstaged and untracked), outside the project's data
 * folder; empty when the host has no git or no tree. `finish_task` judges these: a tool cannot see its turn's steps.
 */
export async function workingChanges(
  host: ToolHostPort | null,
  dataFolder: string | null,
  signal: AbortSignal,
): Promise<readonly string[]> {
  if (host === null) return [];
  const status = await host.call({ tool: 'git.status', input: {} }, { signal }).catch(() => null);
  if (!status?.ok) return [];
  const inData = (path: string): boolean =>
    dataFolder !== null && (path === dataFolder || path.startsWith(`${dataFolder}/`));
  return [
    ...new Set(
      status.output.files
        .filter((file) => !UNCHANGED.has(file.index) || !UNCHANGED.has(file.worktree))
        .filter((file) => file.index !== 'ignored' && file.worktree !== 'ignored')
        .map((file) => file.path)
        .filter((path) => !inData(path)),
    ),
  ].sort();
}
