/**
 * The Lab's API: the mock behaviour (the snapshot and its variants, experiment toggles that persist, suite runs)
 * and the HTTP requests (paths, methods, bodies, response validation).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MOCK_TIMING } from '../../../../src/mocks/timing.ts';
import * as http from '../../api/http-harness.ts';
import { backend, ctx, data, disposeMockBackends, failure } from '../../api/mock-harness.ts';

afterEach(() => {
  disposeMockBackends();
  vi.useRealTimers();
});

describe('lab (MockBackend)', () => {
  it('serves the lab snapshot, its empty variant and its error', async () => {
    await expect(backend().getLab(ctx())).resolves.toEqual(data.endpoints.getLab.populated);
    await expect(backend({ mock: 'empty' }).getLab(ctx())).resolves.toEqual(data.endpoints.getLab.empty);
    expect(await failure(backend({ mock: 'getLab:error' }).getLab(ctx()))).toEqual(data.endpoints.getLab.error.error);
  });

  it('an experiment toggle persists into later snapshots; an unknown experiment is not found', async () => {
    const api = backend({ now: () => Date.parse('2026-10-01T00:00:00.000Z') });
    const target = data.endpoints.getLab.populated.experiments[0];
    if (!target) throw new Error('no experiment');
    const updated = await api.updateLabExperiment(target.id, { enabled: !target.enabled }, ctx());
    expect(updated).toEqual({ ...target, enabled: !target.enabled, updatedAt: '2026-10-01T00:00:00.000Z' });
    const lab = await api.getLab(ctx());
    expect(lab.experiments.find((experiment) => experiment.id === target.id)).toEqual(updated);
    expect(await failure(api.updateLabExperiment('exp-missing', { enabled: true }, ctx()))).toEqual(
      data.errors.labExperimentNotFound.error,
    );
    expect(
      await failure(
        backend({ mock: 'updateLabExperiment:error' }).updateLabExperiment(target.id, { enabled: true }, ctx()),
      ),
    ).toEqual(data.endpoints.updateLabExperiment.error.error);
  });

  it('a suite run answers a fresh run, stores it as lastRun, and differs between runs', async () => {
    const ids = ['run-a', 'run-b'];
    const api = backend({ newId: () => ids.shift() ?? 'run-x', now: () => Date.parse('2026-10-01T00:00:00.000Z') });
    const suite = data.endpoints.getLab.populated.suites.find((candidate) => candidate.lastRun === null);
    if (!suite) throw new Error('no never-run suite');
    const run = await api.runLabSuite(suite.id, ctx());
    expect(run).toMatchObject({ id: 'run-a', suiteId: suite.id, finishedAt: '2026-10-01T00:00:00.000Z' });
    expect(run.cases).toHaveLength(suite.caseCount);
    expect(run.durationMs).toBe(run.cases.reduce((total, result) => total + result.durationMs, 0));
    const lab = await api.getLab(ctx());
    expect(lab.suites.find((candidate) => candidate.id === suite.id)?.lastRun).toEqual(run);
    const again = await api.runLabSuite(suite.id, ctx());
    expect(again.id).toBe('run-b');
    expect(await failure(api.runLabSuite('suite-missing', ctx()))).toEqual(data.errors.labSuiteNotFound.error);
    expect(await failure(backend({ mock: 'runLabSuite:error' }).runLabSuite(suite.id, ctx()))).toEqual(
      data.endpoints.runLabSuite.error.error,
    );
  });

  it('a suite run takes a seeded 1.5–2.5 s before latencyScale', async () => {
    vi.useFakeTimers();
    const api = backend({ latencyScale: 1 });
    const suiteId = data.endpoints.getLab.populated.suites[0]?.id ?? '';
    let settled = false;
    const run = api.runLabSuite(suiteId, ctx()).then((value) => {
      settled = true;
      return value;
    });
    await vi.advanceTimersByTimeAsync(MOCK_TIMING.labRunMs.min - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(MOCK_TIMING.labRunMs.max - MOCK_TIMING.labRunMs.min + 1);
    expect(settled).toBe(true);
    await expect(run).resolves.toMatchObject({ suiteId });
  });
});

describe('lab (HttpBackend)', () => {
  it('getLab GETs /v1/lab and refuses an out-of-range rollout', async () => {
    const lab = http.data.endpoints.getLab.populated;
    const snapshot = http.setup(() => http.json(lab));
    await expect(snapshot.backend.getLab(http.ctx())).resolves.toEqual(lab);
    expect(snapshot.calls[0]?.url.pathname).toBe('/prefix/v1/lab');
    const first = lab.experiments[0];
    if (!first) throw new Error('no experiment');
    const broken = { ...lab, experiments: [{ ...first, rollout: 1.5 }] };
    expect((await http.failure(http.setup(() => http.json(broken)).backend.getLab(http.ctx()))).code).toBe('unknown');
  });

  it('updateLabExperiment PATCHes the experiment with the JSON patch; runLabSuite POSTs a run', async () => {
    const experiment = http.data.endpoints.updateLabExperiment.success;
    const patch = http.setup(() => http.json(experiment));
    await expect(patch.backend.updateLabExperiment('exp-1', { enabled: true }, http.ctx())).resolves.toEqual(
      experiment,
    );
    expect(patch.calls[0]?.url.pathname).toBe('/prefix/v1/lab/experiments/exp-1');
    expect(patch.calls[0]?.init.method).toBe('PATCH');
    const body = patch.calls[0]?.init.body;
    expect(typeof body === 'string' ? JSON.parse(body) : body).toEqual({ enabled: true });

    const run = http.data.endpoints.runLabSuite.success;
    const post = http.setup(() => http.json(run));
    await expect(post.backend.runLabSuite('suite-safety', http.ctx())).resolves.toEqual(run);
    expect(post.calls[0]?.url.pathname).toBe('/prefix/v1/lab/suites/suite-safety/runs');
    expect(post.calls[0]?.init.method).toBe('POST');
    expect(post.calls[0]?.init.body).toBeUndefined();
  });
});
