/**
 * A tool step's duration is the run, not the wait (2026-12-07): a person who leaves an approval card open for a
 * minute does not make the step take a minute. The clock here moves only when the person "answers".
 */
import { describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime } from '../index.ts';
import type { Step } from '../types.ts';
import { done, fakePorts, manualClock, scriptedModel } from '../testing/index.ts';
import { createPreviewToolSet, type PreviewAccess } from '../tools/previews/index.ts';

describe('a step that waited for the person', () => {
  it('counts only the run as its duration', async () => {
    const clock = manualClock();
    const access: PreviewAccess = {
      openPreview: () => Promise.reject(new Error('unused')),
      publishBuild: () => {
        clock.advance(40);
        return Promise.reject(new Error('unused'));
      },
      listBuilds: () => Promise.reject(new Error('unused')),
    };
    const model = scriptedModel([
      [{ type: 'tool_use', id: 'c0', name: 'publish_build', input: { dir: 'dist' } }, done('tool_use')],
      [done('end_turn')],
    ]);
    const runtime = createRuntime(
      fakePorts({ model, clock }),
      { ...CODE_PROFILE, toolFolders: [], maxStepsPerTurn: 4 },
      { jsonSchemaOf: () => ({ type: 'object' }), extraToolSets: [createPreviewToolSet(access)] },
    );
    const session = await runtime.createSession({
      projectId: 'p1',
      title: 'wait',
      mode: 'ask',
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    const steps: Step[] = [];
    await runtime.runTurn(
      session.id,
      'Publish the build.',
      {
        emit: (event) => {
          if (event.type === 'step') steps.push(event.step);
        },
        askPerson: () => {
          clock.advance(60_000);
          return Promise.resolve('allow_once');
        },
      },
      new AbortController().signal,
    );
    const tool = steps.find((step) => step.kind === 'tool');
    expect(tool?.kind === 'tool' ? tool.durationMs : -1).toBeLessThan(60_000);
  });
});
