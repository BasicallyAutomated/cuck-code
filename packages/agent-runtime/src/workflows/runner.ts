/**
 * The workflow runner (A4g.2): deterministic, pass by pass. Each pass runs the script in its code host with the
 * journal so far (./program.ts); each need that comes back is read (./needs.ts), its loops and tier checked
 * (./needs.ts › checkLoops, ./tiers.ts), answered from the step cache when it can be (./cache.ts) and otherwise run
 * through the host's ports; then the next pass. A question nobody has answered yet leaves the run `waiting`; running it
 * again later picks the answer up from the cache.
 *
 * The code host must be a SANDBOX: the runner refuses any other before the first pass, so workflow code never runs
 * in the server's own process (`acceptCodeHost` exists for the package's own tests, which run passes in a child
 * process, and for the verifier's mutant).
 */
import type { Tier } from '@cuckcode/model-routing';
import { stepCacheKey, type StepCachePort } from './cache.ts';
import { checkLoops, readLoopReports, readNeed, stepKey, type LoopMaxes } from './needs.ts';
import { passProgram, readPassOutput } from './program.ts';
import { DEFAULT_FRONTIER_CAP, stepTier, TIER_OF_DIFFICULTY } from './tiers.ts';
import type {
  AgentNeed,
  AgentStepResult,
  AskNeed,
  AskStepResult,
  CallNeed,
  CallStepResult,
  LoopReport,
  OutputNeed,
  OutputStepResult,
  StepRecord,
  StepResult,
  VerifyNeed,
  VerifyStepResult,
  WorkflowEvent,
  WorkflowNeed,
  WorkflowRefusal,
  WorkflowRun,
} from './types.ts';

export type CodeHostKind = 'sandbox' | 'local-process' | 'in-process';

/** Where a pass runs. Only `sandbox` is accepted by default. */
export interface WorkflowCodeHost {
  readonly kind: CodeHostKind;
  run(
    argv: readonly string[],
    signal: AbortSignal,
  ): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }>;
}

export interface WorkflowPorts {
  readonly code: WorkflowCodeHost;
  readonly cache: StepCachePort;
  agent(need: AgentNeed, tier: Tier, signal: AbortSignal): Promise<AgentStepResult>;
  verify(need: VerifyNeed, signal: AbortSignal): Promise<VerifyStepResult>;
  /** The person's answer, or null while the question waits (the host has filed it). */
  ask(need: AskNeed, key: string): Promise<AskStepResult | null>;
  wait(ms: number, signal: AbortSignal): Promise<void>;
  /** Runs another workflow (A4g.12); absent: the host has no chains and every call fails. */
  call?(need: CallNeed, signal: AbortSignal): Promise<CallStepResult>;
  /** Publishes a named output and starts whatever waits on it (A4g.12). */
  output?(need: OutputNeed, signal: AbortSignal): Promise<OutputStepResult>;
  onEvent?(event: WorkflowEvent): void;
}

/** What a version declared about its chain (A4g.12): the workflows it may call and the outputs it may publish. */
export interface DeclaredChain {
  readonly calls: readonly string[];
  readonly outputs: readonly string[];
}

/**
 * A harness's limits on a run (A4g.4): the tiers its agent steps may use, the most rounds any loop may declare, and
 * how many agent steps one run may take. Null: no limit of that kind.
 */
export interface RunLimits {
  readonly allowedTiers: readonly Tier[] | null;
  readonly loopCeiling: number | null;
  readonly maxAgentSteps: number | null;
}

export interface RunOptions {
  /** Names the workflow: one step cache per scope. */
  readonly scope: string;
  readonly script: string;
  readonly args?: unknown;
  readonly now: number;
  readonly seed: number;
  readonly signal: AbortSignal;
  readonly acceptCodeHost?: (host: WorkflowCodeHost) => boolean;
  readonly frontierCap?: number;
  readonly maxPasses?: number;
  /** Needs of one pass run at most this many at a time. */
  readonly concurrency?: number;
  /** The driver program (default ./driver.ts); the verifier swaps in a mutant. */
  readonly driver?: string;
  /** The step cache key (default ./cache.ts › stepCacheKey); the verifier swaps in a mutant. */
  readonly cacheKey?: typeof stepCacheKey;
  /** The tier rule (default ./tiers.ts › stepTier); the verifier swaps in a mutant. */
  readonly tierRule?: typeof stepTier;
  /** The chain the version declared; absent: it declared none, so a call or an output is refused. */
  readonly declared?: DeclaredChain;
  /** The harness's limits (A4g.4); absent: none. */
  readonly limits?: RunLimits;
}

export const onlySandboxes = (host: WorkflowCodeHost): boolean => host.kind === 'sandbox';
const DEFAULT_MAX_PASSES = 400;

const nowMs = (): number => performance.now();

export async function runWorkflow(ports: WorkflowPorts, options: RunOptions): Promise<WorkflowRun> {
  const steps: StepRecord[] = [];
  const journal: Record<string, StepResult> = {};
  const maxes: LoopMaxes = new Map();
  const frontier = new Set<string>();
  const agentSteps = new Set<string>();
  const policy = { frontierCap: options.frontierCap ?? DEFAULT_FRONTIER_CAP };
  let loops: readonly LoopReport[] = [];
  let passes = 0;
  const end = (run: Omit<WorkflowRun, 'steps' | 'loops' | 'passes'>): WorkflowRun => {
    for (const loop of loops) if (loop.stuck) ports.onEvent?.({ type: 'loop.stuck', loop });
    if (run.refusal !== null) ports.onEvent?.({ type: 'refused', refusal: run.refusal });
    return { ...run, steps, loops, passes };
  };
  const refuse = (refusal: WorkflowRefusal): WorkflowRun =>
    end({ status: 'refused', result: null, error: null, refusal });

  if (!(options.acceptCodeHost ?? onlySandboxes)(ports.code)) {
    return refuse({
      code: 'not-a-sandbox',
      stepKey: null,
      detail: `workflow code runs only in a sandbox, not in ${ports.code.kind}`,
    });
  }
  const limit = options.maxPasses ?? DEFAULT_MAX_PASSES;
  while (passes < limit) {
    passes += 1;
    const program = passProgram(
      options.script,
      { args: options.args ?? null, journal, now: options.now, seed: options.seed },
      options.driver,
    );
    if ('tooLarge' in program)
      return refuse({
        code: program.tooLarge,
        stepKey: null,
        detail: 'the workflow or its journal is too large for one pass',
      });
    const raw = await ports.code.run(program.argv, options.signal);
    const output = readPassOutput(raw.stdout, raw.stderr, raw.exitCode);
    loops = readLoopReports(output.loops);
    if (output.status === 'done') return end({ status: 'done', result: output.result, error: null, refusal: null });
    if (output.status === 'failed') return end({ status: 'failed', result: null, error: output.error, refusal: null });
    const needs: WorkflowNeed[] = [];
    const keys = new Set<string>();
    for (const rawNeed of Array.isArray(output.needs) ? (output.needs as readonly unknown[]) : []) {
      const need = readNeed(rawNeed);
      if ('code' in need) return refuse(need);
      const key = stepKey(need.path, need.id);
      if (keys.has(key) || key in journal)
        return refuse({ code: 'duplicate-step', stepKey: key, detail: `two steps share the key ${key}` });
      keys.add(key);
      const loopRefusal = checkLoops(need, maxes) ?? declaredRefusal(need, options) ?? harnessLoop(need, options);
      if (loopRefusal !== null) return refuse(loopRefusal);
      needs.push(need);
    }
    if (needs.length === 0)
      return end({ status: 'failed', result: null, error: 'the pass asked for nothing', refusal: null });
    const tiers = new Map<string, Tier>();
    for (const need of needs) {
      if (need.kind !== 'agent') continue;
      const key = stepKey(need.path, need.id);
      // The harness's tiers first: a tier it does not allow is refused as that, before any budget of the tier.
      const allowed = options.limits?.allowedTiers ?? null;
      const asked = need.tier ?? (need.difficulty === null ? null : TIER_OF_DIFFICULTY[need.difficulty]);
      if (allowed !== null && asked !== null && !allowed.includes(asked))
        return refuse({
          code: 'tier-not-allowed',
          stepKey: key,
          detail: `step ${key} asks for ${asked}; this harness allows ${allowed.join(', ') || 'no tier'}`,
        });
      const decided = (options.tierRule ?? stepTier)(need, frontier.size, policy);
      if (!decided.ok) return refuse(decided.refusal);
      agentSteps.add(key);
      const most = options.limits?.maxAgentSteps ?? null;
      if (most !== null && agentSteps.size > most)
        return refuse({
          code: 'agent-step-budget',
          stepKey: key,
          detail: `this harness allows ${String(most)} agent steps in one run`,
        });
      tiers.set(key, decided.tier);
      if (decided.tier === 'frontier') frontier.add(key);
    }
    const outcome = await answerAll(ports, options, needs, tiers, journal, steps);
    if (outcome === 'waiting') return end({ status: 'waiting', result: null, error: null, refusal: null });
    if (outcome !== null) return end({ status: 'failed', result: null, error: outcome.failed, refusal: null });
  }
  return refuse({
    code: 'too-many-passes',
    stepKey: null,
    detail: `the workflow did not finish in ${String(limit)} passes`,
  });
}

/** Answers one pass's needs, `concurrency` at a time: `waiting` when a question is unanswered, the error on a throw. */
async function answerAll(
  ports: WorkflowPorts,
  options: RunOptions,
  needs: readonly WorkflowNeed[],
  tiers: ReadonlyMap<string, Tier>,
  journal: Record<string, StepResult>,
  steps: StepRecord[],
): Promise<'waiting' | { readonly failed: string } | null> {
  let next = 0;
  /** Set by the workers (an object, so the checks below read what they wrote). */
  const state: { waiting: boolean; failed: string | null } = { waiting: false, failed: null };
  const worker = async (): Promise<void> => {
    while (next < needs.length && state.failed === null) {
      const need = needs[next];
      next += 1;
      if (need === undefined) return;
      const key = stepKey(need.path, need.id);
      const tier = tiers.get(key) ?? null;
      const started = nowMs();
      ports.onEvent?.({ type: 'step.started', key, kind: need.kind, tier });
      const record = (outcome: StepRecord['outcome']): void => {
        const entry: StepRecord = { key, kind: need.kind, tier, outcome, ms: Math.round(nowMs() - started) };
        steps.push(entry);
        ports.onEvent?.({ type: 'step.finished', record: entry });
      };
      try {
        const cacheKey = await (options.cacheKey ?? stepCacheKey)(options.scope, need, tier);
        const cached = cacheKey === null ? null : await ports.cache.get(cacheKey);
        if (cached !== null) {
          journal[key] = cached;
          record('cached');
          continue;
        }
        const result = await answer(ports, need, tier, key, options.signal);
        if (result === null) {
          state.waiting = true;
          record('waiting');
          continue;
        }
        journal[key] = result;
        if (cacheKey !== null) await ports.cache.put(cacheKey, result);
        record('ran');
      } catch (error) {
        state.failed = `step ${key} failed: ${error instanceof Error ? error.message : String(error)}`;
        record('failed');
      }
    }
  };
  const width = Math.max(1, Math.min(options.concurrency ?? 4, needs.length));
  await Promise.all(Array.from({ length: width }, worker));
  if (state.failed !== null) return { failed: state.failed };
  return state.waiting ? 'waiting' : null;
}

async function answer(
  ports: WorkflowPorts,
  need: WorkflowNeed,
  tier: Tier | null,
  key: string,
  signal: AbortSignal,
): Promise<StepResult | null> {
  switch (need.kind) {
    case 'agent':
      return ports.agent(need, tier ?? 'standard', signal);
    case 'verify':
      return ports.verify(need, signal);
    case 'ask':
      return ports.ask(need, key);
    case 'wait': {
      await ports.wait(need.ms, signal);
      return { waitedMs: need.ms };
    }
    case 'call':
      if (ports.call === undefined) throw new Error('this host runs no chained workflows');
      return ports.call(need, signal);
    case 'output':
      if (ports.output === undefined) throw new Error('this host publishes no outputs');
      return ports.output(need, signal);
  }
}

/** A call or an output the version did not declare (A4g.12). */
function declaredRefusal(need: WorkflowNeed, options: RunOptions): WorkflowRefusal | null {
  const key = stepKey(need.path, need.id);
  if (need.kind === 'call' && !(options.declared?.calls ?? []).includes(need.workflow))
    return {
      code: 'undeclared-call',
      stepKey: key,
      detail: `step ${key} calls ${need.workflow}, which this version does not declare`,
    };
  if (need.kind === 'output' && !(options.declared?.outputs ?? []).includes(need.name))
    return {
      code: 'undeclared-output',
      stepKey: key,
      detail: `step ${key} publishes ${need.name}, which this version does not declare`,
    };
  return null;
}

/** A loop that declares more rounds than the harness allows (A4g.4). */
function harnessLoop(need: WorkflowNeed, options: RunOptions): WorkflowRefusal | null {
  const ceiling = options.limits?.loopCeiling ?? null;
  if (ceiling === null) return null;
  const over = need.path.find((segment) => segment.loop !== 'for-each' && segment.max > ceiling);
  if (over === undefined) return null;
  return {
    code: 'loop-over-harness',
    stepKey: stepKey(need.path, need.id),
    detail: `loop ${over.id} declares ${String(over.max)} rounds; this harness allows ${String(ceiling)}`,
  };
}
