/**
 * `get_plan_progress` (A2b.18): registered only when the host attaches the board, read-only, validates its input and
 * hands the board to the model without ids; a refusal comes back as `ok: false`, never as an empty answer.
 */
import { describe, expect, it } from 'vitest';
import {
  attachHostExtension,
  createCatalogue,
  PROGRESS,
  type AnyAgentTool,
  type ProgressToolPort,
} from '@cuckcode/agent-runtime/tools';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { AgentSession } from '@cuckcode/agent-runtime';
import { toolView } from '../../../server/features/progress/tool-port.ts';
import { PROGRESS_RULES } from '../../../server/features/progress/board.ts';
import { buildBoard } from '../../../server/features/progress/board.ts';
import { parseLedger } from '../../../server/features/progress/ledger.ts';
import { clock, LANES, LEDGER, QUESTION } from './fixture.ts';

const SESSION: AgentSession = {
  id: 'sess-1',
  projectId: 'proj-1',
  profile: 'code',
  mode: 'acceptEdits',
  parentId: null,
  subagent: null,
  title: 't',
  status: 'running',
  ledger: { kind: 'session', projectId: 'proj-1', sessionId: 'sess-1' },
  createdAt: 0,
  updatedAt: 0,
};

async function run(tool: AnyAgentTool | undefined, ports: ReturnType<typeof fakePorts>, input: unknown) {
  if (tool === undefined) throw new Error('no such tool');
  const parsed = await tool.input['~standard'].validate(input);
  if (!('value' in parsed)) return { invalid: parsed.issues[0]?.message };
  return tool.execute(
    {
      session: SESSION,
      ports,
      ledger: SESSION.ledger,
      signal: new AbortController().signal,
      emitPart: () => undefined,
    },
    parsed.value,
  );
}

describe('get_plan_progress', () => {
  const board = buildBoard(
    {
      plan: { path: 'LEDGER.md', title: 'T' },
      ledger: parseLedger(LEDGER),
      lanes: LANES,
      questions: [QUESTION],
      machines: [],
      queue: null,
      now: clock.now,
    },
    PROGRESS_RULES,
  );

  it('is absent without the host’s board, and read-only with it', () => {
    const bare = createCatalogue({ ports: fakePorts({ model: scriptedModel([]) }), jsonSchemaOf: () => ({}) });
    expect(bare.get('get_plan_progress')).toBeUndefined();
    const ports = fakePorts({ model: scriptedModel([]) });
    attachHostExtension(ports, PROGRESS, { view: () => Promise.reject(new Error('unused')) });
    const tool = createCatalogue({ ports, jsonSchemaOf: () => ({}) }).get('get_plan_progress');
    expect(tool?.readOnly).toBe(true);
  });

  it('answers the board for the session’s project, and a failure as ok:false', async () => {
    const calls: (string | undefined)[] = [];
    const ports = fakePorts({ model: scriptedModel([]) });
    const port: ProgressToolPort = {
      view(projectId, plan) {
        calls.push(`${projectId} ${plan ?? '-'}`);
        return plan === 'bad.md'
          ? Promise.reject(new Error('That plan does not exist.'))
          : Promise.resolve(toolView({ plans: [board.plan], board }));
      },
    };
    attachHostExtension(ports, PROGRESS, port);
    const catalogue = createCatalogue({ ports, jsonSchemaOf: () => ({}) });
    const ok = await run(catalogue.get('get_plan_progress'), ports, {});
    expect(ok).toMatchObject({ ok: true, value: { board: { totals: { done: 4, left: 5, blocked: 4, total: 9 } } } });
    expect(JSON.stringify(ok)).not.toContain('lane-live');
    expect(await run(catalogue.get('get_plan_progress'), ports, { plan: 'bad.md' })).toMatchObject({
      ok: false,
      message: 'That plan does not exist.',
    });
    expect(calls).toEqual(['proj-1 -', 'proj-1 bad.md']);
  });
});
