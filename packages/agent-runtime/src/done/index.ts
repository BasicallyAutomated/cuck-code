/**
 * Known unknowns on every finished task (A2.29, § Harness ideas 6): "done" never hides "untested on Windows". At a
 * task's end the runtime builds ONE `known_unknowns` part from the plan's open items and the verifier's report and
 * always emits it. Empty is STATED (an empty `items` list is the part saying "nothing left unverified"), never
 * omitted: the part's presence is the guarantee, and `knownUnknownsSummary` is the one sentence for it.
 */
import type { PlanRecord } from '../planning/types.ts';

export type KnownUnknownKind = 'untested' | 'assumption' | 'open_question' | 'skipped';

export interface KnownUnknownItem {
  readonly id: string;
  readonly kind: KnownUnknownKind;
  readonly text: string;
  readonly path: string | null;
}

/**
 * Whether the task's success is backed by evidence (HW.14; the Sample site review: "It's live" after testing only
 * from inside the server). `verified` needs a passing check of the verifier's (a test), or a successful check run in
 * this turn FROM a machine other than the one the result runs on. Anything else is `unverified`, with why.
 */
export type TaskVerifiedBy = 'test' | 'second_machine';

export interface TaskVerification {
  readonly state: 'verified' | 'unverified';
  /** What verified it; null when unverified. */
  readonly by: TaskVerifiedBy | null;
  /** One line (server text): what backed it, or what is missing. */
  readonly reason: string;
}

/** A check this turn ran successfully: where it ran (null: this host, `run_command`) and its command line. */
export interface MachineProbe {
  readonly machine: string | null;
  readonly command: string;
}

/** Structurally the contract's `KnownUnknownsPart` (the unit suite holds them assignable). */
export interface KnownUnknownsPartShape {
  readonly type: 'known_unknowns';
  readonly id: string;
  readonly items: readonly KnownUnknownItem[];
  /** Absent on a part written before HW.14. */
  readonly verification?: TaskVerification;
}

/** How a model names this host in `servedOn` / `checkedFrom`. */
const THIS_HOST = /^(local|here|this host|localhost|sandbox)$/i;
const hostOf = (name: string): string | null => (THIS_HOST.test(name.trim()) ? null : name.trim());

const clipCommand = (command: string): string => {
  const flat = command.replace(/\s+/g, ' ').trim();
  return flat.length <= 80 ? flat : `${flat.slice(0, 79)}…`;
};

/**
 * The task's verification. A test: the verifier ran at least one check and every one it ran passed. A second
 * machine: `servedOn` and `checkedFrom` are both named, they differ, and `probes` holds a successful check run from
 * `checkedFrom` in this turn. Otherwise unverified, saying which of those is missing.
 */
export function verificationOf(input: {
  readonly verifier: VerifierReport | null;
  readonly probes?: readonly MachineProbe[];
  /** The machine the result runs on (a machine id, or "local" for this host). */
  readonly servedOn?: string | null;
  /** The machine the agent says it checked it from. */
  readonly checkedFrom?: string | null;
}): TaskVerification {
  const checks = input.verifier?.checksRun ?? [];
  const failed = checks.filter((check) => !check.ok);
  if (checks.length > 0 && failed.length === 0)
    return {
      state: 'verified',
      by: 'test',
      reason: `${String(checks.length)} check${checks.length === 1 ? '' : 's'} passed: ${checks.map((check) => check.name).join(', ')}`,
    };
  const testPart =
    failed.length > 0 ? `${failed.map((check) => check.name).join(', ')} failed` : 'no test or check passed';
  const servedOn = input.servedOn?.trim() ?? '';
  const checkedFrom = input.checkedFrom?.trim() ?? '';
  let machinePart = 'and no check from a second machine was named (finish_task servedOn and checkedFrom)';
  if (servedOn !== '' && checkedFrom !== '') {
    const from = hostOf(checkedFrom);
    if (from === hostOf(servedOn)) machinePart = `and it was checked only from the machine it runs on (${checkedFrom})`;
    else {
      const probe = (input.probes ?? []).find((candidate) => candidate.machine === from);
      if (probe !== undefined)
        return {
          state: 'verified',
          by: 'second_machine',
          reason: `checked from ${checkedFrom} (it runs on ${servedOn}): ${clipCommand(probe.command)}`,
        };
      machinePart = `and no successful check ran from ${checkedFrom} in this turn`;
    }
  }
  return { state: 'unverified', by: null, reason: `${testPart}, ${machinePart}` };
}

/** What the verifier reports about a finished task. */
export interface VerifierReport {
  readonly checksRun: readonly { readonly name: string; readonly ok: boolean }[];
  readonly checksSkipped: readonly { readonly name: string; readonly reason: string }[];
  /** Files the task changed (root-relative). */
  readonly changedPaths: readonly string[];
  /** Files a test that passed covers, as far as the verifier can tell. */
  readonly coveredPaths: readonly string[];
}

export const MAX_UNTESTED_ITEMS = 20;

const NOT_CODE = /\.(md|mdx|txt|json|ya?ml|toml|lock|svg|png|jpe?g|gif|css|html)$/i;

export function buildKnownUnknowns(input: {
  /** The part's id (the host's generator). */
  readonly id: string;
  readonly plan: PlanRecord | null;
  readonly verifier: VerifierReport | null;
  /** What the agent itself assumed or left open, beyond the plan's own lists. */
  readonly assumptions?: readonly string[];
  readonly openQuestions?: readonly string[];
  /** The task's verification (HW.14); absent: not stated (a bare test). */
  readonly verification?: TaskVerification;
}): KnownUnknownsPartShape {
  const items: Omit<KnownUnknownItem, 'id'>[] = [];
  const add = (kind: KnownUnknownKind, text: string, path: string | null = null): void => {
    if (!items.some((item) => item.kind === kind && item.text === text)) items.push({ kind, text, path });
  };
  const { plan, verifier } = input;
  if (plan !== null) {
    for (const text of plan.document.assumptions) add('assumption', text);
    for (const text of plan.document.knownUnknowns) add('open_question', text);
    for (const step of plan.document.steps) {
      const progress = plan.progress[step.id] ?? 'pending';
      if (progress !== 'done') add('skipped', `step ${step.id} (${step.title}) did not finish: ${progress}`);
    }
  }
  for (const text of input.assumptions ?? []) add('assumption', text);
  for (const text of input.openQuestions ?? []) add('open_question', text);
  if (verifier === null) {
    add('skipped', 'no verifier ran on this task');
  } else {
    for (const check of verifier.checksRun) if (!check.ok) add('skipped', `${check.name} failed`);
    for (const check of verifier.checksSkipped) add('skipped', `${check.name} skipped: ${check.reason}`);
    const covered = new Set(verifier.coveredPaths);
    const untested = verifier.changedPaths.filter((path) => !NOT_CODE.test(path) && !covered.has(path));
    for (const path of untested.slice(0, MAX_UNTESTED_ITEMS))
      add('untested', `${path} was changed and no passing test covers it`, path);
    if (untested.length > MAX_UNTESTED_ITEMS) {
      add(
        'untested',
        `${String(untested.length - MAX_UNTESTED_ITEMS)} more changed files have no passing test covering them`,
      );
    }
  }
  return {
    type: 'known_unknowns',
    id: input.id,
    items: items.map((item, index) => ({ ...item, id: `${input.id}:${String(index + 1)}` })),
    ...(input.verification === undefined ? {} : { verification: input.verification }),
  };
}

/** The one line for a part: empty is said, not left blank. */
export function knownUnknownsSummary(part: KnownUnknownsPartShape): string {
  if (part.verification?.state === 'unverified' && part.items.length === 0)
    return `Unverified: ${part.verification.reason}.`;
  if (part.items.length === 0) return 'Nothing left unverified: every step is done and every changed file is covered.';
  const count = (kind: KnownUnknownKind): number => part.items.filter((item) => item.kind === kind).length;
  return `Not verified: ${String(count('untested'))} untested, ${String(count('assumption'))} assumed, ${String(count('open_question'))} open, ${String(count('skipped'))} skipped.`;
}

/** Ends a finished task: builds the part and hands it to the transcript. Always emits, whatever is in it. */
export function emitKnownUnknowns(
  emit: (part: KnownUnknownsPartShape) => void,
  input: Parameters<typeof buildKnownUnknowns>[0],
): KnownUnknownsPartShape {
  const part = buildKnownUnknowns(input);
  emit(part);
  return part;
}
