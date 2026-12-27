/**
 * Runs' mock fragment: serves the variants in src/mocks/runs.mock.ts (it holds no data itself). The live run moves
 * one step per read of the list (starting → up → passed), so the topology view's live updates show against the mock;
 * a stop or a start is kept for the session, so the view reads it.
 */
import type {
  ApiError,
  CodeLineageEntry,
  CodeReplay,
  CodeSessionFork,
  MatrixImageKind,
  MatrixRun,
  Run,
  runsApi,
} from '../../contract/index.ts';
import { createRunsMocks, liveRunAt, MOCK_LINEAGE_SESSION, MOCK_LIVE_RUN } from '../../../mocks/runs.mock.ts';
import { acceptedCell, MATRIX_ACCEPTABLE, mockMatrixPng } from '../../../mocks/test-matrices.mock.ts';
import { codeApi } from '../../contract/code.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

const IMAGE_KINDS = ['baseline', 'current', 'diff'] as const satisfies readonly MatrixImageKind[];

export const createRunsMock: MockFeature<typeof runsApi> = (mock) => {
  let step = 0;
  const changed = new Map<string, Run>();
  const matrices = new Map<string, MatrixRun>();
  const matrix = (matrixId: string): MatrixRun | undefined =>
    matrices.get(matrixId) ??
    mock.data.endpoints.listMatrices.populated.matrices.find((candidate) => candidate.id === matrixId);
  const children: CodeLineageEntry[] = [];
  /** A session the code workspace does not hold answers not_found, like the server (null: code is switched off). */
  const sessionOf = (sessionId: string, variants: { readonly error: ApiError }): void => {
    if (mock.code === null) throw new ApiFailure(variants.error.error);
    mock.code.session(sessionId);
  };
  const live = (): Run => changed.get(MOCK_LIVE_RUN) ?? liveRunAt(step);
  const find = (runId: string): Run | undefined =>
    changed.get(runId) ??
    (runId === MOCK_LIVE_RUN ? live() : mock.data.endpoints.listRuns.populated.runs.find((run) => run.id === runId));
  /** An unknown code project answers not_found, like the code module's own routes (null: code is switched off). */
  const projectOf = (projectId: string): void => {
    mock.code?.requireProject(projectId);
  };
  return {
    listRuns: ({ path }, ctx) => {
      const variants = mock.data.endpoints.listRuns;
      return mock.query('listRuns', path.projectId, null, ctx, variants, (mode) => {
        projectOf(path.projectId);
        if (mode === 'empty') return variants.empty;
        const runs = variants.populated.runs.map((run) =>
          run.id === MOCK_LIVE_RUN ? live() : (changed.get(run.id) ?? run),
        );
        const started = [...changed.values()].filter((run) => !variants.populated.runs.some((p) => p.id === run.id));
        step += 1;
        return { runs: [...started, ...runs] };
      });
    },
    startRun: ({ path, body }, ctx) =>
      mock.mutation('startRun', null, ctx, mock.data.endpoints.startRun, () => {
        projectOf(path.projectId);
        const run: Run = {
          ...mock.data.endpoints.startRun.success,
          id: mock.newId(),
          projectId: path.projectId,
          name: body.name,
          createdAt: mock.iso(),
          timeoutSeconds: body.timeoutSeconds,
        };
        changed.set(run.id, run);
        return run;
      }),
    getRun: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getRun;
      return mock.query('getRun', path.runId, null, ctx, variants, () => {
        const run = find(path.runId);
        if (run === undefined) throw new ApiFailure(variants.error.error);
        return run;
      });
    },
    stopRun: ({ path }, ctx) =>
      mock.mutation('stopRun', null, ctx, mock.data.endpoints.stopRun, () => {
        const run = find(path.runId);
        if (run === undefined) throw new ApiFailure(mock.data.endpoints.stopRun.error.error);
        const stopped: Run = {
          ...run,
          state: 'stopped',
          endedAt: mock.iso(),
          roles: run.roles.map((r) => (r.endedAt === null ? { ...r, state: 'stopped', endedAt: mock.iso() } : r)),
        };
        changed.set(stopped.id, stopped);
        return stopped;
      }),
    getRunArtifact: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getRunArtifact;
      return mock.query('getRunArtifact', path.artifactId, null, ctx, variants, (mode) => {
        const content = mode === 'empty' ? variants.empty : variants.populated;
        // An unknown run, or an artifact the run does not list, answers not_found like the server.
        const run = find(path.runId);
        if (!run?.artifacts.some((artifact) => artifact.id === path.artifactId))
          throw new ApiFailure(variants.error.error);
        return content;
      });
    },
    listMatrices: ({ path }, ctx) => {
      const variants = mock.data.endpoints.listMatrices;
      return mock.query('listMatrices', path.projectId, null, ctx, variants, (mode) => {
        projectOf(path.projectId);
        if (mode === 'empty') return variants.empty;
        const known = variants.populated.matrices.map((run) => matrices.get(run.id) ?? run);
        const started = [...matrices.values()].filter((run) => !known.some((k) => k.id === run.id));
        return { matrices: [...started, ...known] };
      });
    },
    startMatrix: ({ path, body }, ctx) =>
      mock.mutation('startMatrix', null, ctx, mock.data.endpoints.startMatrix, () => {
        projectOf(path.projectId);
        const run: MatrixRun = {
          ...mock.data.endpoints.startMatrix.success,
          id: mock.newId(),
          projectId: path.projectId,
          name: body.name,
          page: body.page,
          createdAt: mock.iso(),
        };
        matrices.set(run.id, run);
        return run;
      }),
    getMatrix: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getMatrix;
      return mock.query('getMatrix', path.matrixId, null, ctx, variants, () => {
        const run = matrix(path.matrixId);
        if (run === undefined) throw new ApiFailure(variants.error.error);
        return run;
      });
    },
    getMatrixImage: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getMatrixImage;
      return mock.query('getMatrixImage', `${path.matrixId}:${path.cellId}:${path.kind}`, null, ctx, variants, () => {
        const cell = matrix(path.matrixId)?.cells.find((candidate) => candidate.id === path.cellId);
        const kind = IMAGE_KINDS.find((candidate) => candidate === path.kind);
        if (cell === undefined || kind === undefined || !cell.images[kind]) throw new ApiFailure(variants.error.error);
        return { ...variants.populated, kind, pngBase64: mockMatrixPng(kind) };
      });
    },
    acceptMatrixCell: ({ path }, ctx) =>
      mock.mutation('acceptMatrixCell', null, ctx, mock.data.endpoints.acceptMatrixCell, () => {
        const run = matrix(path.matrixId);
        const cell = run?.cells.find((candidate) => candidate.id === path.cellId);
        if (run === undefined || cell === undefined || !MATRIX_ACCEPTABLE.has(cell.state))
          throw new ApiFailure(mock.data.endpoints.acceptMatrixCell.error.error);
        const accepted: MatrixRun = { ...run, cells: run.cells.map((c) => (c.id === cell.id ? acceptedCell(c) : c)) };
        matrices.set(accepted.id, accepted);
        return accepted;
      }),
    // Forks and replays (A5.13): a fork or a replay of the populated session is kept as a child, so the view reads it.
    getCodeSessionLineage: ({ path }, ctx) => {
      const variants = mock.data.endpoints.getCodeSessionLineage;
      return mock.query('getCodeSessionLineage', path.sessionId, null, ctx, variants, (mode) => {
        sessionOf(path.sessionId, variants);
        const base = mode === 'empty' ? variants.empty : variants.populated;
        const mine = children.filter((child) => child.sourceSessionId === path.sessionId);
        return {
          ...base,
          sessionId: path.sessionId,
          children: [...(path.sessionId === MOCK_LINEAGE_SESSION ? base.children : []), ...mine],
        };
      });
    },
    forkCodeSession: ({ path, body }, ctx) => {
      const variants = mock.data.endpoints.forkCodeSession;
      return mock.mutation('forkCodeSession', { turnId: body.turnId, stepIndex: body.stepIndex }, ctx, variants, () => {
        const steps = mock.data.endpoints.getCodeSessionLineage.populated.steps;
        sessionOf(path.sessionId, variants);
        const kept = steps.filter((step) => step.turnId === body.turnId);
        if (kept.length === 0 || (body.stepIndex !== null && !kept.some((s) => s.stepIndex === body.stepIndex)))
          throw new ApiFailure(variants.error.error);
        const fork: CodeSessionFork = {
          ...variants.success,
          sessionId: mock.newId(),
          title: body.title ?? variants.success.title,
        };
        children.push({
          sessionId: fork.sessionId,
          sourceSessionId: path.sessionId,
          kind: 'fork',
          title: fork.title,
          fromTurnId: body.turnId,
          fromStepIndex: body.stepIndex,
          modelId: null,
          matched: null,
          createdAt: mock.iso(),
        });
        return fork;
      });
    },
    replayCodeSession: ({ body }, ctx) => {
      const variants = mock.data.endpoints.replayCodeSession;
      return mock.mutation('replayCodeSession', { modelId: body.modelId }, ctx, variants, () => {
        sessionOf(body.sourceSessionId, variants);
        const replay: CodeReplay = {
          ...variants.success,
          sessionId: mock.newId(),
          modelId: body.modelId ?? variants.success.modelId,
        };
        children.push({
          sessionId: replay.sessionId,
          sourceSessionId: body.sourceSessionId,
          kind: 'replay',
          title: replay.title,
          fromTurnId: body.untilTurnId,
          fromStepIndex: body.untilStepIndex,
          modelId: replay.modelId,
          matched: replay.matched,
          createdAt: mock.iso(),
        });
        return replay;
      });
    },
    // @gen:handlers
  };
};

/** Runs' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const runsMockFragment: MockFragment<typeof runsApi> = {
  // Reads the code workspace (an unknown code project answers not_found).
  needs: [codeApi],
  data: createRunsMocks,
  handlers: createRunsMock,
};
