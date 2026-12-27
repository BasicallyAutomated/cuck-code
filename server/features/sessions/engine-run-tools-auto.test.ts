/**
 * A chat switched to Auto while its reply runs (owner turns 681/686/695, first-leap open item 7): the run's lent tools
 * stop asking at the NEXT tool call, not when the reply ends. They were pre-allowed at the start (nothing judged
 * them), so before this the gate failed closed to the person for the rest of the reply. Negative control: in Ask the
 * same call still asks.
 */
import { describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime } from '@cuckcode/agent-runtime';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { defineTool, defineToolSet } from '@cuckcode/agent-runtime/tools';
import type { StandardSchemaV1 } from '@cuckcode/memory';
import { lendTools } from './engine-run-tools.ts';

const anyInput: StandardSchemaV1<Record<string, never>> = {
  '~standard': { version: 1, vendor: 'test', validate: () => ({ value: {} }) },
};

describe('a run started in Ask and switched to Auto mid-reply', () => {
  it('asks in Ask, and the next lent tool call after the switch runs with no card', async () => {
    const writes: number[] = [];
    const local = defineToolSet('local', () => [
      defineTool({
        name: 'write_note',
        description: 'Writes a note.',
        input: anyInput,
        inputJsonSchema: { type: 'object' },
        readOnly: false,
        effect: 'edit',
        tier: 1,
        target: () => 'note.md',
        execute() {
          writes.push(writes.length);
          return Promise.resolve({ ok: true, value: 'written' });
        },
      }),
    ]);
    const ports = fakePorts({ model: scriptedModel([]) });
    const runtime = createRuntime(
      ports,
      { ...CODE_PROFILE, toolFolders: ['local'] },
      { jsonSchemaOf: () => ({ type: 'object' }), extraToolSets: [local], harness: { dataFolder: '.cuck' } },
    );
    const ceiling = { max: 'bypass', reason: 'keys' } as const;
    const session = await runtime.createSession({ projectId: 'p', title: 'cc', mode: 'ask', ceiling });
    const offered = runtime.catalogue.forFolders(['local']);
    const cards: string[] = [];
    const lent = lendTools(
      {
        ports,
        session,
        turnId: 't1',
        task: 'write it',
        offered,
        emit: () => undefined,
        ask: (action) => {
          cards.push(action.tool);
          return Promise.resolve('allow_once');
        },
        engineJudges: false,
        harness: runtime.harness,
      },
      offered,
    );
    const tool = lent.tools.find((candidate) => candidate.name === 'write_note');
    if (tool === undefined) throw new Error('write_note was not lent');
    const signal = new AbortController().signal;
    expect(await tool.call({}, signal)).toMatchObject({ ok: true });
    expect(cards).toEqual(['write_note']);
    await runtime.setMode(session.id, 'auto', ceiling);
    expect(await tool.call({}, signal)).toMatchObject({ ok: true });
    expect(cards).toEqual(['write_note']);
    expect(writes).toHaveLength(2);
    lent.uninstall();
  });
});
