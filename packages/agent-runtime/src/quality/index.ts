/**
 * Round two's quality program (docs/architecture/quality-program.md; A5.42): the switches, the ports and the stubs
 * each lane replaces. `qualityHooks` builds the bundle the turn loop is given; whatever a host does not supply is the
 * stub, so a bundle is always whole.
 */
import { checkpointRef } from '../loop/checkpoint.ts';
import { parentDecides } from '../subagents/worker.ts';
import { contextShape } from './stubs/context.ts';
import { doneGate } from './stubs/done-gate.ts';
import { fileState } from './stubs/file-state.ts';
import { reviewer } from './stubs/review.ts';
import { syntaxGate } from './stubs/syntax-gate.ts';
import { testProtect } from './stubs/test-protect.ts';
import { unfinishedIntentGate } from './unfinished-intent.ts';
import {
  PASS,
  type ContextShapePort,
  type FileStatePort,
  type QualityHooks,
  type ReviewFinding,
  type ReviewPort,
  type StopGateInput,
  type StopGatePort,
  type SyntaxGatePort,
  type TestProtectPort,
} from './ports.ts';
import { QUALITY_ALL_OFF, type QualitySwitches } from './switches.ts';
import type { AgentSession } from '../types.ts';
import { QUALITY_CHECK_SWITCHES, type QualityCheckKind } from '../checks/kinds.ts';
import { runQualityCheck } from '../verifier/checks.ts';
import { changedTheTree } from '../checks/turn-changed.ts';
import { openPlanFor } from '../planning/harness.ts';

export * from './switches.ts';
export * from './ports.ts';
export * from './loop-seams.ts';

/** The stubs, by port (a host or a test may start from these). */
export const QUALITY_STUBS = { syntaxGate, testProtect, doneGate, reviewer, fileState, contextShape } as const;

/** The order the stop gates are asked in (an id not listed comes after these, in the order given). */
export const STOP_GATE_ORDER = [
  // The cheapest check, first: a reply that ended on a next step it did not take is sent back before anything reads it.
  'unfinished',
  'done',
  'tests',
  'repro',
  'review',
  'diff-size',
  'duplication',
  // HYGIENE's own gate (server/features/quality/lanes/hygiene.ts): before the session's end, whose handoff must
  // describe finished work.
  'property-tests',
  'session-end',
] as const;

const MAX_FINDINGS_SHOWN = 10;

/** One finding as the coder is told it. */
export const findingLine = (finding: ReviewFinding): string =>
  `- [${finding.severity}] ${finding.path}${finding.line === null ? '' : `:${String(finding.line)}`}: ${finding.failure}`;

/**
 * The reviewer as a stop gate (switch `diffReviewer`): at a turn's end that changed files, its surviving findings go
 * back to the coder as one message. It is given the task and the change, never the steps (the transcript).
 *
 * Not for a worker whose parent decides (a model it named or escalated to, ../subagents/worker.ts): the parent is its
 * reviewer, checking the diff and running the checks itself before it confirms, corrects or escalates, the way the
 * ladder's own review already leaves such a worker alone. Reviewed here too, the worker's turn hung on a second
 * reviewer one rung up; where that rung had no model to run on, finished work came back "not done" (2026-11-28: a
 * Claude Code parent's Qwen worker, its review routed to a Fireworks model whose key was refused).
 */
export function reviewStopGate(port: ReviewPort, protect: TestProtectPort): StopGatePort {
  return {
    id: 'review',
    switch: 'diffReviewer',
    async atStop(input) {
      if (input.changedPaths.length === 0 || parentDecides(input.session.subagent)) return PASS;
      const findings = await port.review({
        ports: input.ports,
        session: input.session,
        task: input.task,
        changedPaths: input.changedPaths,
        baseRef: input.checkpointId == null ? null : checkpointRef(input.checkpointId),
        lastText: input.lastText,
        harness: input.harness,
        verifier: null,
        assertionFlagsOf: (change) => protect.assertionFlags(change),
        signal: input.signal,
      });
      if (findings.length === 0) return PASS;
      const shown = findings.slice(0, MAX_FINDINGS_SHOWN).map(findingLine);
      return {
        verdict: 'return',
        check: `review: ${String(findings.length)} finding${findings.length === 1 ? '' : 's'}`,
        message: [
          'A reviewer who read only the task and the diff found these. Fix each one, or say why it is out of scope:',
          ...shown,
        ].join('\n'),
      };
    },
  };
}

/** How long after a plan finished its turn still counts as working under it. */
const PLAN_TURN_MS = 6 * 60 * 60 * 1000;

/**
 * Whether the turn's change was made under a plan the person approved: the plan already split the work into the steps
 * they approved, so the diff cap never asks for it to be split again and parked (2026-11-29: a website's six approved
 * steps, finished and verified, were sent back to keep one and park the rest, and the agent's `git add -A` while
 * complying then stopped the plan). Its own open plan (or an ancestor's) approved, or one that finished this turn.
 */
async function underApprovedPlan(input: StopGateInput): Promise<boolean> {
  const store = input.harness?.planStore;
  if (store === undefined) return false;
  const open = await openPlanFor(store, input.ports, input.session);
  if (open !== null) return open.status === 'approved' || open.status === 'needs_reapproval';
  const latest = await store.latest(input.session.id);
  return latest !== null && latest.status === 'done' && input.ports.clock.now() - latest.updatedAt < PLAN_TURN_MS;
}

/**
 * A quality check (../checks/kinds.ts) as a stop gate under its switch:/**
 * A quality check (../checks/kinds.ts) as a stop gate under its switch: at a turn's end that changed files, a
 * `failed` answer sends the coder back with its findings. Any other answer (`skipped`: not built, `error`) passes:
 * these are hygiene checks over a change, never its definition of done.
 */
export function checkStopGate(kind: Extract<QualityCheckKind, 'duplication' | 'diff-size'>): StopGatePort {
  return {
    id: kind,
    switch: QUALITY_CHECK_SWITCHES[kind],
    async atStop(input) {
      // Files a shell command wrote are no `changedPaths`: a turn that ran any tool is read (../checks/diff-lines.ts).
      if (!changedTheTree(input)) return PASS;
      if (kind === 'diff-size' && (await underApprovedPlan(input))) return PASS;
      const result = await runQualityCheck(
        kind,
        {
          task: {
            id: input.turnId,
            sessionId: input.session.id,
            projectId: input.session.projectId,
            changedPaths: input.changedPaths,
            addedTests: [],
          },
          ports: input.ports,
          signal: input.signal,
          turn: { input: input.task },
        },
        () => input.ports.clock.now(),
      );
      if (result.outcome !== 'failed') return PASS;
      return {
        verdict: 'return',
        check: `${kind}${result.detail === null ? '' : `: ${result.detail}`}`,
        message: [
          `The ${kind} check failed${result.detail === null ? '' : `: ${result.detail}`}.`,
          ...result.findings.map((line) => `- ${line}`),
        ].join('\n'),
      };
    },
  };
}

/** What a host supplies; everything left out is the stub. */
export interface QualityHooksInput {
  readonly switches: (session: AgentSession, signal: AbortSignal) => Promise<QualitySwitches>;
  readonly syntaxGate?: SyntaxGatePort;
  readonly testProtect?: TestProtectPort;
  readonly doneGate?: StopGatePort;
  readonly reviewer?: ReviewPort;
  /** Further stop gates (the session's end: server/features/sessions/session-end.ts, through the HORIZON lane). */
  readonly stopGates?: readonly StopGatePort[];
  readonly fileState?: FileStatePort;
  readonly context?: ContextShapePort;
  /** Whether the unfinished-work check runs for a turn of this session (a project's protection; absent: always). */
  readonly unfinishedWork?: (session: AgentSession) => Promise<boolean>;
}

const orderOf = (id: string): number => {
  const at = (STOP_GATE_ORDER as readonly string[]).indexOf(id);
  return at === -1 ? STOP_GATE_ORDER.length : at;
};

/** The whole bundle: the host's ports where given, the stubs elsewhere, the stop gates in `STOP_GATE_ORDER`. */
export function qualityHooks(input: QualityHooksInput): QualityHooks {
  const protect = input.testProtect ?? testProtect;
  const gates = [
    unfinishedIntentGate(input.unfinishedWork),
    input.doneGate ?? doneGate,
    reviewStopGate(input.reviewer ?? reviewer, protect),
    checkStopGate('diff-size'),
    checkStopGate('duplication'),
    ...(input.stopGates ?? []),
  ];
  // A stable sort: gates with the same place keep the order given.
  const ordered = gates
    .map((gate, at) => ({ gate, at }))
    .sort((a, b) => orderOf(a.gate.id) - orderOf(b.gate.id) || a.at - b.at);
  return {
    switches: input.switches,
    syntaxGate: input.syntaxGate ?? syntaxGate,
    testProtect: protect,
    stopGates: ordered.map((entry) => entry.gate),
    fileState: input.fileState ?? fileState,
    context: input.context ?? contextShape,
  };
}

/** Every stub with the given switches (default: all off), for a host with nothing of its own and for the proof. */
export const inertQualityHooks = (switches: QualitySwitches = QUALITY_ALL_OFF): QualityHooks =>
  qualityHooks({ switches: () => Promise.resolve(switches) });
