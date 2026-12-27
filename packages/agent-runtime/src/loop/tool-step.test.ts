/**
 * Stop ends a turn even while its tool call is blocked (apphost, 2026-11-25: `publish_build` hung on the engine, the
 * cancel route answered 204 and the turn stayed running). The host tool here never answers and never reads the
 * signal; the turn must end `stopped` soon after the abort. Negative control: without `untilStopped` the same turn
 * would wait on the tool forever, which `within` turns into a failed assertion.
 */
import { describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime } from '../index.ts';
import { done, fakePorts, scriptedModel } from '../testing/index.ts';
import { createPreviewToolSet, type PreviewAccess } from '../tools/previews/index.ts';
import { Stopped, untilStopped } from './tool-step.ts';

async function within<T>(ms: number, work: Promise<T>): Promise<T | 'timed out'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'timed out'>((resolve) => {
    timer = setTimeout(() => {
      resolve('timed out');
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

describe('untilStopped', () => {
  it('answers what the work answers, and passes its failure on', async () => {
    const signal = new AbortController().signal;
    await expect(untilStopped(Promise.resolve(3), signal)).resolves.toBe(3);
    await expect(untilStopped(Promise.reject(new Error('boom')), signal)).rejects.toThrow('boom');
  });

  it('abandons work that never ends once the signal aborts, and refuses at once on an aborted signal', async () => {
    const stop = new AbortController();
    const waiting = untilStopped(never<number>(), stop.signal);
    setTimeout(() => {
      stop.abort();
    }, 10);
    const outcome = await within(
      1_000,
      waiting.catch((error: unknown) => error),
    );
    expect(outcome).toBeInstanceOf(Stopped);
    expect((outcome as Stopped).message).toBe('cancelled_by_person');
    await expect(untilStopped(never(), stop.signal)).rejects.toBeInstanceOf(Stopped);
  });
});

describe('a turn stopped while publish_build is blocked', () => {
  it('ends stopped, though the host never answers', async () => {
    const seen = { publishing: false };
    const access: PreviewAccess = {
      openPreview: () => never(),
      publishBuild: () => {
        seen.publishing = true;
        return never();
      },
      listBuilds: () => never(),
    };
    const model = scriptedModel([
      [{ type: 'tool_use', id: 'c0', name: 'publish_build', input: { dir: 'dist' } }, done('tool_use')],
      [done('end_turn')],
    ]);
    const runtime = createRuntime(
      fakePorts({ model }),
      { ...CODE_PROFILE, toolFolders: [], maxStepsPerTurn: 4 },
      { jsonSchemaOf: () => ({ type: 'object' }), extraToolSets: [createPreviewToolSet(access)] },
    );
    const session = await runtime.createSession({
      projectId: 'p1',
      title: 'publish',
      mode: 'bypass',
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    const stop = new AbortController();
    const turn = runtime.runTurn(
      session.id,
      'Publish the build.',
      { emit: () => undefined, askPerson: () => Promise.resolve('allow_once') },
      stop.signal,
    );
    const started = Date.now();
    while (!seen.publishing && Date.now() - started < 2_000) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(seen.publishing).toBe(true);
    stop.abort();
    const ended = await within(2_000, turn);
    expect(ended).not.toBe('timed out');
    if (ended !== 'timed out') expect(ended.status).toBe('stopped');
  });
});
