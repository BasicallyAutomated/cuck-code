/**
 * Both engines (2026-11-29): a Claude Code run's lent tools go through this app's gate with the session's plan
 * (./engine-run-tools.ts › lendTools, the runtime's harness). While the plan is approved for one step only, a lent
 * edit of the other step's file is refused; once the person closes the plan, the same call runs. Negative control:
 * the refusal before the close.
 */
import { describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  closeSessionPlan,
  createRuntime,
  newPlan,
  withCritique,
  type PlanRecord,
} from '@cuckcode/agent-runtime';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { defineTool, defineToolSet } from '@cuckcode/agent-runtime/tools';
import type { StandardSchemaV1 } from '@cuckcode/memory';
import { lendTools } from './engine-run-tools.ts';

const pathInput: StandardSchemaV1<{ path: string }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (value) =>
      typeof value === 'object' && value !== null && typeof (value as { path?: unknown }).path === 'string'
        ? { value: { path: (value as { path: string }).path } }
        : { issues: [{ message: 'path' }] },
  },
};

describe('a Claude Code run under a closed plan', () => {
  it('a lent edit of a step not approved is refused while the plan is open, and runs once it is closed', async () => {
    const writes: string[] = [];
    const local = defineToolSet('local', () => [
      defineTool({
        name: 'write_note',
        description: 'Writes a file.',
        input: pathInput,
        inputJsonSchema: { type: 'object' },
        readOnly: false,
        effect: 'edit',
        tier: 1,
        target: (input) => input.path,
        execute(_context, input) {
          writes.push(input.path);
          return Promise.resolve({ ok: true, value: 'written' });
        },
      }),
    ]);
    const ports = fakePorts({ model: scriptedModel([]) });
    const runtime = createRuntime(
      ports,
      { ...CODE_PROFILE, toolFolders: ['local'] },
      {
        jsonSchemaOf: () => ({ type: 'object' }),
        extraToolSets: [local],
        harness: { dataFolder: '.cuck' },
      },
    );
    const session = await runtime.createSession({
      projectId: 'p',
      title: 'cc',
      mode: 'bypass',
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    const step = (id: string) => ({
      id,
      title: id,
      files: [{ path: `src/${id}.ts`, isNew: false }],
      reuses: [],
      check: 'a test',
      laneId: null,
      estimate: null,
    });
    const doc = {
      title: 'P',
      context: 'c',
      decisions: [],
      steps: [step('a'), step('b')],
      lanes: [],
      risks: [],
      assumptions: [],
      knownUnknowns: [],
    };
    const plan: PlanRecord = {
      ...withCritique(
        newPlan({ id: 'plan-1', projectId: 'p', sessionId: session.id, document: doc, now: 1 }),
        { ok: true, problems: [] },
        2,
      ),
      status: 'approved',
      approvedStepIds: ['a'],
    };
    await runtime.harness.planStore.save(plan);
    const offered = runtime.catalogue.forFolders(['local']);
    const lent = lendTools(
      {
        ports,
        session,
        turnId: 't1',
        task: 'now the tax table',
        offered,
        emit: () => undefined,
        ask: null,
        harness: runtime.harness,
      },
      offered,
    );
    const tool = lent.tools.find((candidate) => candidate.name === 'write_note');
    if (tool === undefined) throw new Error('write_note was not lent');
    const signal = new AbortController().signal;
    const refused = await tool.call({ path: 'src/b.ts' }, signal);
    expect(refused).toMatchObject({ ok: false });
    expect(refused.ok ? '' : refused.message).toContain('belongs to a step the person has not approved yet');
    expect(writes).toEqual([]);
    expect((await closeSessionPlan(runtime.harness.planStore, session.id, 3, 'me')).ok).toBe(true);
    expect(await tool.call({ path: 'src/b.ts' }, signal)).toMatchObject({ ok: true });
    expect(writes).toEqual(['src/b.ts']);
    lent.uninstall();
  });
});
