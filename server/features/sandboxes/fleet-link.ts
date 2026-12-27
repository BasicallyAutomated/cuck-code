/**
 * How one runner appears on the fleet (./service.ts `connected`): the engine line on its card, and the JobControl the
 * pressure ladder and the board's Stop act through — docker pause / unpause to freeze and thaw a job, stop to end it.
 */
import type { FleetEngine } from '../../../src/api/contract/index.ts';
import type { RunnerCapabilities } from '../../../runner/src/capabilities.ts';
import type { JobControl } from '../fleet/machine.ts';
import type { RunnerConnection } from './link.ts';

/** The card's engine line from what the runner reported at connect. */
export function engineOf(caps: RunnerCapabilities): FleetEngine {
  return {
    engine: caps.engine,
    version: caps.engineVersion,
    mode: caps.mode,
    runtime: caps.runtime,
    cpuCap: caps.cpuCap,
    notes: caps.notes,
  };
}

/**
 * The fleet's JobControl for one runner. `sandboxes` maps each sandbox id to the fleet job that holds it; a job this
 * runner holds no sandbox for is answered false, so the board records that it could not act instead of pretending.
 */
export function runnerJobControl(
  connection: RunnerConnection,
  sandboxes: ReadonlyMap<string, { readonly runnerId: string; readonly jobId: string }>,
): JobControl {
  const act = async (jobId: string, op: 'pause' | 'unpause' | 'stop'): Promise<boolean> => {
    for (const [sandboxId, tracked] of sandboxes) {
      if (tracked.jobId !== jobId || tracked.runnerId !== connection.runnerId) continue;
      await connection.call({ op, args: { sandboxId } });
      return true;
    }
    return false;
  };
  return {
    freeze: (jobId) => act(jobId, 'pause'),
    thaw: (jobId) => act(jobId, 'unpause'),
    stop: (jobId) => act(jobId, 'stop'),
  };
}
