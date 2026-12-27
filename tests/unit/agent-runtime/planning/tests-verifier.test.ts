/**
 * The verifier from the tests a task ran (A2.29 with A2.22): `run_tests` jobs read again at the task's end. A pass
 * that is not stale covers the changed files; a failure is a failed check; a stale, queued or missing job is skipped
 * with why; no job at all says no tests ran. And end to end: a runtime with the host's `TESTS` attached ends a task
 * with that report in its `known_unknowns` part.
 */
import { describe, expect, it } from 'vitest';
import {
  buildKnownUnknowns,
  CODE_PROFILE,
  createRuntime,
  testJobVerifier,
  type ModeCeiling,
  type RuntimeEvent,
  type Step,
  type SurfaceProfile,
} from '@cuckcode/agent-runtime';
import { attachHostExtension, TESTS, type TestJobListing, type TestsToolPort } from '@cuckcode/agent-runtime/tools';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { person } from '../support.ts';

const job = (id: string, over: Partial<TestJobListing>): TestJobListing => ({
  id,
  status: 'passed',
  snapshot: 'abc123',
  stale: false,
  cached: false,
  summary: { total: 10, passed: 10, failed: 0, skipped: 0 },
  files: null,
  waitingFor: null,
  output: null,
  ...over,
});

const ran = (id: string): Step => ({
  kind: 'tool',
  index: 0,
  durationMs: 1,
  decision: 'mode',
  call: { id: `c-${id}`, name: 'run_tests', input: {} },
  outcome: { ok: true, value: job(id, { status: 'queued' }) },
});

function port(jobs: Readonly<Record<string, TestJobListing>>): TestsToolPort {
  return {
    start: () => Promise.resolve({ ok: true, job: job('j1', { status: 'queued' }) }),
    get: (_session, id) => Promise.resolve(jobs[id] ?? null),
  };
}

describe('testJobVerifier', () => {
  it('a passing, current job covers the changed files: nothing is left unverified', async () => {
    const report = await testJobVerifier(port({ j1: job('j1', {}) }), {
      sessionId: 's',
      steps: [ran('j1')],
      changedPaths: ['src/a.ts'],
    });
    expect(buildKnownUnknowns({ id: 'k', plan: null, verifier: report }).items).toEqual([]);
  });

  it('a failure, a stale pass, an unfinished job and no job at all are all stated', async () => {
    const failing = await testJobVerifier(
      port({
        j1: job('j1', { status: 'failed', summary: { total: 10, passed: 7, failed: 3, skipped: 0 } }),
        j2: job('j2', { stale: true }),
        j3: job('j3', { status: 'running' }),
      }),
      { sessionId: 's', steps: [ran('j1'), ran('j2'), ran('j3'), ran('gone')], changedPaths: ['src/a.ts'] },
    );
    const text = JSON.stringify(buildKnownUnknowns({ id: 'k', plan: null, verifier: failing }).items);
    expect(text).toContain('tests j1 (3 of 10) failed');
    expect(text).toContain('which the work has moved past');
    expect(text).toContain('still running');
    expect(text).toContain('the job is gone');
    expect(text).toContain('src/a.ts was changed and no passing test covers it');
    const none = await testJobVerifier(port({}), { sessionId: 's', steps: [], changedPaths: ['src/a.ts'] });
    expect(JSON.stringify(buildKnownUnknowns({ id: 'k', plan: null, verifier: none }).items)).toContain(
      'no tests ran in this task',
    );
  });
});

describe('the runtime with the host test jobs attached', () => {
  const CEILING: ModeCeiling = { max: 'bypass', reason: 'keys' };
  const PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['tests'], maxStepsPerTurn: 4 };

  it('ends a task that ran tests with their report, not "no verifier ran"', async () => {
    const model = scriptedModel([
      [{ type: 'tool_use', id: 'r', name: 'run_tests', input: {} }, done('tool_use')],
      [{ type: 'text.delta', text: 'ok' }, done('end_turn')],
    ]);
    const ports = fakePorts({ model });
    attachHostExtension(ports, TESTS, port({ j1: job('j1', {}) }));
    const runtime = createRuntime(ports, PROFILE, { jsonSchemaOf: () => ({ type: 'object' }) });
    const session = await runtime.createSession({ projectId: 'p', title: 's', mode: 'bypass', ceiling: CEILING });
    const io = person();
    await runtime.runTurn(session.id, 'test it', io, new AbortController().signal);
    const parts = io.events.flatMap((event: RuntimeEvent) =>
      event.type === 'part' && event.part.type === 'known_unknowns' ? [event.part] : [],
    );
    expect(parts).toHaveLength(1);
    expect(JSON.stringify(parts[0])).not.toContain('no verifier ran');
  });
});
