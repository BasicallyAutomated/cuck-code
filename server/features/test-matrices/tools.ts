/**
 * Test matrices as an agent tool set (A4.5's remainder; DESIGN.md § Harness ideas 12): the `matrices` folder, passed by
 * the server's session wiring (server/features/tools/index.ts › serverToolSets) like the runs folder.
 *
 *   start_test_matrix        a matrix of this session's project; answers at once with its id. A NON-READ tool: the
 *                            runtime's gate decides it (in `auto` the reviewer, in `ask` the person); then the
 *                            project's own rule (someone who may work in it), and on each named worker the person's
 *                            machine level, decide as they do for the Runs tab.
 *   get_test_matrix          a matrix of this project: every cell's machine, state, share of pixels moved against its
 *                            last good version, where they moved, its attempts and why. A read (the project's read rule).
 *   accept_test_matrix_cell  takes one changed, flaky or new shot as the cell's last good version. A NON-READ tool,
 *                            and it needs exactly what the view's Accept needs: the right to work in the project.
 */
import * as z from 'zod';
import { defineTool, defineToolSet, type ToolSet } from '../../../packages/agent-runtime/src/tools/types.ts';
import type { MatrixRun } from '../../../src/api/contract/runs.ts';
import { startMatrixRequestSchema } from '../../../src/api/worker/http/runs.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode, type OpenProject } from '../code/workspace.ts';
import { matricesOf, startMatrixFor } from './module.ts';
import { decodePng } from './png.ts';
import type { MatrixService } from './service.ts';

/** One cell as the agent reads it. */
export interface MatrixCellListing {
  readonly id: string;
  readonly browser: string;
  readonly os: string | null;
  readonly viewport: string;
  readonly machine: string | null;
  readonly state: string;
  /** Percent of pixels moved against the last good version, or null (no baseline, no shot). */
  readonly movedPercent: number | null;
  /** The box the moved pixels are in, in the shot's pixels, or null. */
  readonly movedArea: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly reason: string | null;
  readonly attempts: readonly string[];
}

export interface MatrixListing {
  readonly id: string;
  readonly name: string;
  readonly page: string;
  /** running, passed, changed or failed. */
  readonly state: string;
  readonly cells: readonly MatrixCellListing[];
  readonly retryRules: readonly string[];
}

/** The pixels the diff image paints red (./diff.ts): their bounding box, or null. */
function movedArea(service: MatrixService, run: MatrixRun, cellId: string): MatrixCellListing['movedArea'] {
  let image;
  try {
    image = decodePng(Buffer.from(service.image(run.id, cellId, 'diff').pngBase64, 'base64'));
  } catch {
    return null;
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < image.height; y += 1)
    for (let x = 0; x < image.width; x += 1) {
      const at = (y * image.width + x) * 4;
      if (image.data[at] === 230 && image.data[at + 1] === 20 && image.data[at + 2] === 60) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

export function matrixListing(run: MatrixRun, service: MatrixService): MatrixListing {
  return {
    id: run.id,
    name: run.name,
    page: run.page.path,
    state: run.state,
    retryRules: run.retryRules,
    cells: run.cells.map((cell) => ({
      id: cell.id,
      browser: cell.browser,
      os: cell.os,
      viewport: `${cell.viewport.name} ${String(cell.viewport.width)}×${String(cell.viewport.height)}`,
      machine: cell.machineName,
      state: cell.state,
      movedPercent: cell.diffShare === null ? null : Math.round(cell.diffShare * 10_000) / 100,
      movedArea:
        cell.images.diff && cell.diffShare !== null && cell.diffShare > 0 ? movedArea(service, run, cell.id) : null,
      reason: cell.reason,
      attempts: cell.attempts.map(
        (attempt) => `${attempt.at} ${attempt.machineName} ${attempt.outcome}: ${attempt.note}`,
      ),
    })),
  };
}

const browser = z.enum(['chromium', 'firefox', 'webkit']);
const startInput = z.object({
  name: z.string().min(1).max(100).describe('A short name; the last good version is kept per name and cell.'),
  page: z
    .string()
    .min(1)
    .max(512)
    .describe('The page, a file path inside the project ("index.html", "dist/index.html").'),
  targets: z
    .array(
      z.object({
        browser,
        os: z
          .enum(['linux', 'windows', 'macos'])
          .nullable()
          .optional()
          .describe('The operating system; leave out for any.'),
      }),
    )
    .min(1)
    .max(12),
  viewports: z
    .array(
      z.object({
        name: z.string().regex(/^[a-z0-9-]{1,40}$/),
        width: z.number().int().min(100).max(4000),
        height: z.number().int().min(100).max(4000),
      }),
    )
    .min(1)
    .max(4),
  workers: z
    .array(
      z.object({
        machine_id: z.string().describe('A paired machine from list_machines.'),
        folder: z.string().min(1).max(1024).describe('The project’s folder there (inside one of its --root folders).'),
      }),
    )
    .max(4)
    .optional()
    .describe('Paired machines that may shoot too, each in a Sandbox lease as you, the project’s branch synced there.'),
  threshold_share: z.number().min(0).max(1).optional(),
  tolerance: z.number().int().min(0).max(255).optional(),
  retries: z.number().int().min(0).max(3).optional(),
  settle_ms: z.number().int().min(0).max(10_000).optional(),
});
const getInput = z.object({
  matrix_id: z.string().min(1).max(100),
  wait_seconds: z
    .number()
    .int()
    .min(0)
    .max(300)
    .optional()
    .describe('Wait up to this long for a running matrix to finish (default 0: answer now).'),
});
const acceptInput = z.object({ matrix_id: z.string().min(1).max(100), cell_id: z.string().min(1).max(200) });

/** What the tools need from the host: the session's person and their project. */
export interface MatrixToolAccess {
  start(sessionId: string, projectId: string, request: z.infer<typeof startInput>): Promise<MatrixListing>;
  get(projectId: string, matrixId: string, waitSeconds: number): Promise<MatrixListing>;
  accept(projectId: string, matrixId: string, cellId: string): Promise<MatrixListing>;
}

const refusal = (error: unknown) => {
  if (error instanceof HttpError) return { ok: false as const, reason: 'refused' as const, message: error.message };
  throw error;
};

export function createMatrixToolSet(access: MatrixToolAccess): ToolSet {
  return defineToolSet('matrices', () => [
    defineTool<typeof startInput, MatrixListing>({
      name: 'start_test_matrix',
      description:
        'Starts a TEST MATRIX of a page of this project in the background and answers at once with its id: the page ' +
        'is shot in every target (a browser, optionally on an operating system) and viewport, each on a machine that ' +
        'reports what the target needs — the server host first, then the paired machines you name in workers (a ' +
        'Sandbox lease as you; below that level, or offline, they are left out and say why). A worker shoots the ' +
        'project’s BRANCH as committed (uncommitted edits are not there). Every shot is diffed against the last good ' +
        'version of its cell; a run with nothing changed becomes the new last good version. Follow it with ' +
        'get_test_matrix.',
      input: startInput,
      inputJsonSchema: z.toJSONSchema(startInput),
      readOnly: false,
      effect: 'execute',
      tier: 2,
      target: (input) => `test matrix ${input.name}`,
      async execute(context, input) {
        try {
          return { ok: true, value: await access.start(context.session.id, context.session.projectId, input) };
        } catch (error) {
          return refusal(error);
        }
      },
    }),
    defineTool<typeof getInput, MatrixListing>({
      name: 'get_test_matrix',
      description:
        'Reads a test matrix of this project: its state (running, passed, changed, failed) and every cell’s machine, ' +
        'state (new, passed, changed, flaky, failed, unplaced, accepted), the percent of pixels moved against its last ' +
        'good version and the box they moved in, why, and each attempt (on a worker: the browser and the synced commit). ' +
        'Reading changes nothing.',
      input: getInput,
      inputJsonSchema: z.toJSONSchema(getInput),
      readOnly: true,
      effect: 'execute',
      tier: 2,
      target: (input) => `test matrix ${input.matrix_id}`,
      async execute(context, input) {
        try {
          return {
            ok: true,
            value: await access.get(context.session.projectId, input.matrix_id, input.wait_seconds ?? 0),
          };
        } catch (error) {
          return refusal(error);
        }
      },
    }),
    defineTool<typeof acceptInput, MatrixListing>({
      name: 'accept_test_matrix_cell',
      description:
        'Takes one cell’s new shot (a changed, flaky or new one) as that cell’s last good version: later runs are ' +
        'diffed against it. Only for a change that is meant; it needs the right to work in the project.',
      input: acceptInput,
      inputJsonSchema: z.toJSONSchema(acceptInput),
      readOnly: false,
      effect: 'edit',
      tier: 2,
      target: (input) => `test matrix ${input.matrix_id} cell ${input.cell_id}`,
      async execute(context, input) {
        try {
          return { ok: true, value: await access.accept(context.session.projectId, input.matrix_id, input.cell_id) };
        } catch (error) {
          return refusal(error);
        }
      },
    }),
  ]);
}

const WAIT_POLL_MS = 500;

/** The host side, for the person a session runs as: the same rules as the routes (./module.ts › addMatrixRoutes). */
export function matrixToolAccess(services: AppServices, principal: Principal): MatrixToolAccess {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const open = (projectId: string, need: 'read' | 'work'): Promise<OpenProject> =>
    withTenant(services.db, tenant, (db) => openForCode(db, services, principal, projectId, need));
  /** The matrix, when it is this project's (another project's is `not_found`, as the routes answer). */
  const ofProject = async (projectId: string, matrixId: string): Promise<MatrixService> => {
    const service = await matricesOf(services);
    if (service.projectOf(matrixId) !== projectId) throw new HttpError('not_found', 'No such matrix run.');
    return service;
  };
  return {
    async start(sessionId, projectId, input) {
      const project = await open(projectId, 'work');
      const parsed = startMatrixRequestSchema.safeParse({
        name: input.name,
        page: { kind: 'file', path: input.page },
        targets: input.targets.map((target) => ({ browser: target.browser, os: target.os ?? null })),
        viewports: input.viewports,
        ...(input.workers === undefined
          ? {}
          : { workers: input.workers.map((worker) => ({ machineId: worker.machine_id, folder: worker.folder })) }),
        ...(input.threshold_share === undefined ? {} : { thresholdShare: input.threshold_share }),
        ...(input.tolerance === undefined ? {} : { tolerance: input.tolerance }),
        ...(input.retries === undefined ? {} : { retries: input.retries }),
        ...(input.settle_ms === undefined ? {} : { settleMs: input.settle_ms }),
      });
      if (!parsed.success) throw new HttpError('validation', parsed.error.issues[0]?.message ?? 'Not a matrix.');
      const run = await startMatrixFor(services, principal, project, parsed.data, sessionId);
      return matrixListing(run, await matricesOf(services));
    },
    async get(projectId, matrixId, waitSeconds) {
      await open(projectId, 'read');
      const service = await ofProject(projectId, matrixId);
      const deadline = Date.now() + waitSeconds * 1000;
      while (service.view(matrixId).state === 'running' && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, WAIT_POLL_MS));
      return matrixListing(service.view(matrixId), service);
    },
    async accept(projectId, matrixId, cellId) {
      // The view's Accept is the project's work rule; the agent's is the same.
      await open(projectId, 'work');
      const service = await ofProject(projectId, matrixId);
      return matrixListing(await service.accept(matrixId, cellId), service);
    },
  };
}
