/**
 * The quality ports a bench run's app harness gets (A5.43; docs/architecture/end-task-benchmark.md § Arms): the SAME
 * wiring the server gives a person's sessions (../../quality/wiring.ts › laneWiring: each lane's ports, stop gates and
 * starting-context slots), built against the run's throwaway engine (./pool-model.ts), so an arm measures the bodies
 * the app would really run, never only the runtime's stubs. Which switches those ports carry (`carried`) decides
 * which arms the harness accepts (./own.ts): an arm that turns on a switch nothing here gives a body is refused.
 */
import type { AgentSession, ContextSection } from '@cuckcode/agent-runtime';
import { resolveQualitySwitches, type QualityArm, type QualitySwitchKey } from '@cuckcode/agent-runtime/quality';
import type { Principal } from '../../../core/auth/principal.ts';
import type { AppServices } from '../../../core/module.ts';
import { laneWiring } from '../../quality/wiring.ts';
import { composeStartContext, RULES_SLOT, sectionOf } from '../../sessions/start-context.ts';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RunnerOutputPort } from '@cuckcode/agent-runtime/tools';
import { armHooks, carriedSwitches, isBaseline, type BenchQualityPorts } from './arms.ts';
import { benchDoneHarness } from './bench-done.ts';
import type { HarnessRun } from './harness.ts';
import { BENCHMARK_PROJECT, type OwnHarnessOptions, type TrialExtras } from './own.ts';

/**
 * Switches a trial carries through its own runtime rather than a lane's port: the verification gate (./bench-done.ts,
 * the server's implicit definition run in the trial's tree) and runner-output summaries (`trialRunnerOutput`).
 */
const TRIAL_CARRIED: readonly QualitySwitchKey[] = ['defaultDone', 'stopGate', 'runnerOutput'];
/**
 * Switches that do nothing in an in-hub turn whatever is built (they act on Claude Code engine runs only), so an
 * in-hub arm that turns them on measures exactly what it would without them.
 */
const NOT_IN_HUB: readonly QualitySwitchKey[] = ['claudeCodeHooks'];

/** Where a trial keeps runner logs: inside its tree, excluded from git so no metric or judge ever counts them. */
const LOG_FOLDER = '.cuck/scratch/logs';

/** The runner-output port for a trial tree (the server's ../../quality/lanes/hygiene-ports.ts, written locally). */
export function trialRunnerOutput(dir: string): RunnerOutputPort {
  let saved = 0;
  let excluded = false;
  return {
    enabled: () => Promise.resolve(true),
    async saveLog(_session, name, text) {
      try {
        if (!excluded) {
          const exclude = path.join(dir, '.git', 'info', 'exclude');
          const current = await readFile(exclude, 'utf8').catch(() => '');
          if (!current.split('\n').includes('.cuck/')) {
            await mkdir(path.dirname(exclude), { recursive: true });
            await appendFile(exclude, `${current.endsWith('\n') || current === '' ? '' : '\n'}.cuck/\n`);
          }
          excluded = true;
        }
        saved += 1;
        const relative = `${LOG_FOLDER}/${name}-${String(saved)}.log`;
        const absolute = path.join(dir, ...relative.split('/'));
        await mkdir(path.dirname(absolute), { recursive: true });
        await writeFile(absolute, text, 'utf8');
        return relative;
      } catch {
        return null;
      }
    },
  };
}

/** What a trial's runtime gets for its arm: the done gate's verifier and the runner-output port, by switch. */
export function trialExtras(run: HarnessRun): TrialExtras {
  if (run.arm === undefined || run.arm === null || isBaseline(run.arm)) return {};
  const switches = resolveQualitySwitches({ arm: run.arm }).switches;
  const harness = benchDoneHarness(
    { dir: run.dir, projectId: BENCHMARK_PROJECT, sandbox: run.sandbox ?? [], env: run.env ?? {} },
    switches,
  );
  return {
    ...(harness === undefined ? {} : { harness }),
    ...(switches.runnerOutput ? { runnerOutput: trialRunnerOutput(run.dir) } : {}),
  };
}

export interface BenchQuality {
  readonly ports: BenchQualityPorts;
  readonly carried: ReadonlySet<QualitySwitchKey>;
  /** What ./own.ts › ownHarness takes: the hooks, the sections and the carried switches. */
  readonly harness: Pick<OwnHarnessOptions, 'quality' | 'sections' | 'carried' | 'extras'>;
}

/** The ports of `principal` in the engine whose `services` these are (see the header). */
export function benchQuality(services: AppServices, principal: Principal): BenchQuality {
  const wiring = laneWiring(services, principal);
  const { startSlots = [], ...hookPorts } = wiring;
  const ports: BenchQualityPorts = { ...hookPorts, startSlots };
  const carried = new Set<QualitySwitchKey>([...carriedSwitches(ports), ...TRIAL_CARRIED, ...NOT_IN_HUB]);
  const slots = [RULES_SLOT, ...startSlots];
  const sections = (
    arm: QualityArm | null,
  ): ((session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>) | undefined => {
    if (arm === null || isBaseline(arm)) return undefined;
    const switches = resolveQualitySwitches({ arm }).switches;
    return async (session, signal) =>
      (await composeStartContext(slots, { session, switches, reason: 'startup', signal }, services.log)).map(sectionOf);
  };
  return {
    ports,
    carried,
    harness: { quality: (arm) => armHooks(arm, hookPorts), sections, carried, extras: trialExtras },
  };
}
