/**
 * A write in Plan mode answers the way out (2026-12-01, "SlingShot Example": a Plan-mode model that wanted to rewrite a
 * file wrote its to-do list twenty times instead and never submitted the plan). The call is refused with words that
 * name submit_plan and say nothing is written before the person approves; it is refused before the gate, so no
 * approval card is filed for it, and nothing is written. Control: the same call outside Plan mode runs.
 */
import { describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime, decideAction, type ActionRequest, type Mode } from '@cuckcode/agent-runtime';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { jsonSchemaOf, noteTools, type Effects } from '../support.ts';

const WAY_OUT =
  'Plan mode: describe this change in your plan with submit_plan; nothing is written until the person approves';

describe('a write in Plan mode', () => {
  it('the policy refuses it with the way out', () => {
    const verdict = decideAction({
      mode: 'plan',
      tool: { name: 'write_file', folder: 'files', readOnly: false },
      effect: 'edit',
      paths: ['examples/slingshot.html'],
      plan: null,
      dataFolder: null,
    });
    expect(verdict).toEqual({ allow: false, reason: WAY_OUT });
  });

  async function turnIn(mode: Mode) {
    const effects: Effects = { writes: [], hangNext: false };
    const model = scriptedModel([
      [
        { type: 'tool_use', id: 'c0', name: 'write_note', input: { path: 'examples/slingshot.html' } },
        done('tool_use'),
      ],
      [done('end_turn')],
    ]);
    const runtime = createRuntime(
      fakePorts({ model }),
      { ...CODE_PROFILE, toolFolders: ['local'], maxStepsPerTurn: 4 },
      { jsonSchemaOf, extraToolSets: [noteTools(effects)] },
    );
    const session = await runtime.createSession({
      projectId: 'p1',
      title: 'slingshot',
      mode,
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    const asked: ActionRequest[] = [];
    const turn = await runtime.runTurn(
      session.id,
      'Rewrite the slingshot page.',
      {
        emit: () => undefined,
        askPerson: (action) => {
          asked.push(action);
          return Promise.resolve('allow_once');
        },
      },
      new AbortController().signal,
    );
    const step = turn.steps.find((candidate) => candidate.kind === 'tool');
    return { effects, asked, step };
  }

  it('in a turn: the result names submit_plan, nobody is asked, nothing is written', async () => {
    const { effects, asked, step } = await turnIn('plan');
    expect(step?.kind === 'tool' && step.outcome.ok).toBe(false);
    const message = step?.kind === 'tool' && !step.outcome.ok ? step.outcome.message : '';
    expect(message).toContain(WAY_OUT);
    expect(asked, 'no approval card for a Plan-mode write').toHaveLength(0);
    expect(effects.writes).toEqual([]);
  });

  it('control: outside Plan mode the same call runs', async () => {
    const { effects, step } = await turnIn('bypass');
    expect(step?.kind === 'tool' && step.outcome.ok).toBe(true);
    expect(effects.writes).toEqual(['examples/slingshot.html']);
  });
});
