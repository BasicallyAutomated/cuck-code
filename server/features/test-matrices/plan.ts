/**
 * A matrix's cells and where each runs (A4.5, pure): one cell per target × viewport; each placed on a machine that
 * REPORTS what the target needs (its operating system, through the fleet's own rule, ../fleet/capability.ts) and has
 * a shooter for its browser. A cell no machine fits is `unplaced`, with why: unknown is never a fit.
 */
import type {
  MatrixBrowser,
  MatrixOs,
  MatrixTarget,
  MatrixViewport,
  StartMatrixRequest,
} from '../../../src/api/contract/runs.ts';
import type { CapabilityReport } from '../../../packages/tool-host/src/protocol/index.ts';
import { matchCapability } from '../fleet/capability.ts';

export const DEFAULT_TOLERANCE = 24;
export const DEFAULT_THRESHOLD = 0.002;
export const DEFAULT_RETRIES = 2;
export const DEFAULT_SETTLE_MS = 250;

/** A machine a matrix can place on: what it reported, and the browsers its shooter has. */
export interface MatrixMachine {
  readonly id: string;
  readonly name: string;
  readonly online: boolean;
  readonly capabilities: CapabilityReport | null;
  readonly browsers: readonly MatrixBrowser[];
  /** Why it cannot shoot at all now (a worker the person may not lease, no sandbox there), or absent. */
  readonly unavailable?: string | null;
}

export interface PlannedCell {
  readonly id: string;
  readonly target: MatrixTarget;
  readonly viewport: MatrixViewport;
  /** The machines that fit, best first (the first is tried; a retry moves to the next). */
  readonly fits: readonly MatrixMachine[];
  /** Why none fits, or null. */
  readonly why: string | null;
}

export const cellId = (target: MatrixTarget, viewport: MatrixViewport): string =>
  `${target.browser}-${target.os ?? 'any'}-${viewport.name}`;

/** Why `machine` cannot shoot `target`, or null when it can. */
export function misfit(machine: MatrixMachine, target: MatrixTarget): string | null {
  if (machine.unavailable !== undefined && machine.unavailable !== null)
    return `${machine.name}: ${machine.unavailable}`;
  if (!machine.online) return `${machine.name} is offline`;
  const miss = matchCapability(machine.capabilities, target.os === null ? undefined : { os: target.os });
  if (miss !== null)
    return miss.need === 'unreported'
      ? `${machine.name} has not reported its operating system`
      : `${machine.name} is not ${miss.wanted}`;
  if (!machine.browsers.includes(target.browser)) return `${machine.name} has no ${target.browser} to shoot with`;
  return null;
}

export function planCells(request: StartMatrixRequest, machines: readonly MatrixMachine[]): readonly PlannedCell[] {
  const cells: PlannedCell[] = [];
  for (const target of request.targets) {
    const fits = machines.filter((machine) => misfit(machine, target) === null);
    const why =
      fits.length > 0
        ? null
        : machines.length === 0
          ? 'No machine can shoot pages.'
          : `No machine fits ${target.browser}${target.os === null ? '' : ` on ${target.os}`}: ${machines
              .map((machine) => misfit(machine, target) ?? '')
              .join('; ')}.`;
    for (const viewport of request.viewports) cells.push({ id: cellId(target, viewport), target, viewport, fits, why });
  }
  return cells;
}

/** The first problem with a request beyond its shape, or null. */
export function matrixProblem(request: StartMatrixRequest): string | null {
  const path = request.page.path;
  if (path.startsWith('/') || path.split(/[\\/]/).includes('..'))
    return 'The page is a path inside the project’s folder.';
  const machines = (request.workers ?? []).map((worker) => worker.machineId);
  if (new Set(machines).size !== machines.length) return 'A machine is named twice in workers.';
  const ids = new Set<string>();
  for (const target of request.targets)
    for (const viewport of request.viewports) {
      const id = cellId(target, viewport);
      if (ids.has(id)) return `Two cells are ${id}.`;
      ids.add(id);
    }
  return null;
}

/** The retry rules a run follows, said with its own numbers. */
export function retryRules(retries: number, thresholdShare: number, tolerance: number): readonly string[] {
  return [
    `A shot that could not be taken is tried again up to ${String(retries)} times, on another machine that fits when there is one.`,
    `A shot with more than ${(thresholdShare * 100).toFixed(2)} % of its pixels moved (a channel by more than ${String(tolerance)}) is taken once more on the same machine: it is changed only when both shots differ from the baseline; when they differ from each other it is flaky.`,
    'A shot under the threshold passes and is never retried.',
    'When no cell changed, failed or was flaky, the shots become the last good version; a changed cell keeps its baseline until someone accepts the new shot.',
  ];
}

export const NORMAL_OS: readonly MatrixOs[] = ['linux', 'windows', 'macos'];
