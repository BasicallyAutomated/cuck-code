/** The Lab's mock fragment: one in-memory snapshot; experiment toggles and suite runs are applied to it. */
import type { Id, LabExperiment, LabSnapshot, labApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { generateLabRun, labRunDelayMs, createLabMocks } from '../../../mocks/lab.mock.ts';
import { MOCK_TIMING } from '../../../mocks/timing.ts';
import { pendUntilAborted, sleep } from '../delay.ts';
import { mutationBehavior } from '../mock-scenario.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createLabMock: MockFeature<typeof labApi> = (mock) => {
  const { getLab, updateLabExperiment, runLabSuite } = mock.data.endpoints;
  const seededEmpty = mock.scenario.seedsEmpty('getLab');
  let lab: LabSnapshot = seededEmpty ? getLab.empty : getLab.populated;
  /** Runs started per suite in this backend's life (seeds each new run differently). */
  const runs = new Map<Id, number>();

  return {
    getLab: (_params, ctx) =>
      mock.query('getLab', undefined, null, ctx, getLab, (mode) =>
        mode === 'empty' && !seededEmpty ? getLab.empty : lab,
      ),

    updateLabExperiment: ({ path: { experimentId }, body: patch }, ctx) =>
      mock.mutation('updateLabExperiment', { experimentId, enabled: patch.enabled }, ctx, updateLabExperiment, () => {
        const current = lab.experiments.find((experiment) => experiment.id === experimentId);
        if (!current) throw new ApiFailure(mock.data.errors.labExperimentNotFound.error);
        const next: LabExperiment = { ...current, enabled: patch.enabled, updatedAt: mock.iso() };
        lab = {
          ...lab,
          experiments: lab.experiments.map((experiment) => (experiment.id === experimentId ? next : experiment)),
        };
        return next;
      }),

    /** A run takes a seeded 1.5–2.5 s (before `latencyScale`), then becomes the suite's `lastRun`. */
    runLabSuite: ({ path: { suiteId } }, ctx) =>
      mock.run('runLabSuite', { suiteId }, ctx, async (signal) => {
        const behavior = mutationBehavior(mock.scenario.next('runLabSuite'));
        if (behavior === 'pend') return pendUntilAborted(signal);
        const runIndex = (runs.get(suiteId) ?? 0) + 1;
        const duration =
          behavior === 'slow'
            ? MOCK_TIMING.slowRequestMs + MOCK_TIMING.labRunMs.max
            : labRunDelayMs(mock.seed, suiteId, runIndex);
        await sleep(mock.latency(duration), signal);
        if (behavior === 'fail') throw new ApiFailure(runLabSuite.error.error);
        if (!lab.suites.some((suite) => suite.id === suiteId)) {
          throw new ApiFailure(mock.data.errors.labSuiteNotFound.error);
        }
        const run = generateLabRun(mock.seed, suiteId, runIndex, mock.newId(), mock.now());
        if (!run) throw new ApiFailure(mock.data.errors.labSuiteNotFound.error);
        runs.set(suiteId, runIndex);
        lab = {
          ...lab,
          suites: lab.suites.map((suite) => (suite.id === suiteId ? { ...suite, lastRun: run } : suite)),
        };
        return run;
      }),
    // @gen:handlers
  };
};

/** Lab's fragment for the mock backend's table (./fragments.ts): loaded on the first lab request. */
export const labMockFragment: MockFragment<typeof labApi> = { data: createLabMocks, handlers: createLabMock };
