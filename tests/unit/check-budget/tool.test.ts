/**
 * `get_check_budget` (A2b.16): offered only when the host attaches the budget, read-only, answers the budget for the
 * session's own project and session, keeps an unknown cost null (never 0), and a failure comes back as `ok: false`.
 */
import { describe, expect, it } from 'vitest';
import { attachHostExtension, createCatalogue, type AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import { CHECK_BUDGET, type CheckBudgetToolPort } from '@cuckcode/agent-runtime/checks';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { AgentSession } from '@cuckcode/agent-runtime';
import type { CheckBudgetToolView } from '@cuckcode/agent-runtime/checks';
import { generateCheckBudget, generateCheckPlans } from '../../../src/mocks/check-budget.mock.ts';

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

/** The mock budget as a host would hand it to the model (server/features/check-budget/tool-port.ts does this). */
function toolView(): CheckBudgetToolView {
  const view = generateCheckBudget();
  return {
    preset: view.preset,
    presetFrom: view.presetFrom,
    switches: view.switches,
    spend: view.spend.map(({ kind, calls, costUsd, unpriced, runs, caught }) => ({
      kind,
      calls,
      costUsd,
      unpriced,
      runs,
      caught,
    })),
    suggestions: view.suggestions,
    plans: generateCheckPlans().map(({ taskId, summary }) => ({ taskId, summary })),
    windowDays: view.windowDays,
  };
}

describe('get_check_budget', () => {
  it('is absent without the host’s budget, and read-only with it', () => {
    const bare = createCatalogue({ ports: fakePorts({ model: scriptedModel([]) }), jsonSchemaOf: () => ({}) });
    expect(bare.get('get_check_budget')).toBeUndefined();
    const ports = fakePorts({ model: scriptedModel([]) });
    attachHostExtension(ports, CHECK_BUDGET, { view: () => Promise.reject(new Error('unused')) });
    const tool = createCatalogue({ ports, jsonSchemaOf: () => ({}) }).get('get_check_budget');
    expect(tool?.readOnly).toBe(true);
    expect(tool?.effect).toBe('memory');
  });

  it('answers the session’s own budget and plans, an unknown cost as null, a failure as ok:false', async () => {
    const calls: string[] = [];
    let fail = false;
    const port: CheckBudgetToolPort = {
      view(projectId, sessionId) {
        calls.push(`${projectId} ${sessionId}`);
        return fail ? Promise.reject(new Error('The project is gone.')) : Promise.resolve(toolView());
      },
    };
    const ports = fakePorts({ model: scriptedModel([]) });
    attachHostExtension(ports, CHECK_BUDGET, port);
    const catalogue = createCatalogue({ ports, jsonSchemaOf: () => ({}) });
    const ok = await run(catalogue.get('get_check_budget'), ports, {});
    expect(ok).toMatchObject({
      ok: true,
      value: { preset: 'balanced', suggestions: [{ kind: 'supervisor', runs: 31 }] },
    });
    const value = (
      ok as { value: { spend: { kind: string; costUsd: number | null; unpriced: string[] }[]; plans: unknown[] } }
    ).value;
    expect(value.spend.find((entry) => entry.kind === 'research')).toMatchObject({
      costUsd: null,
      unpriced: ['no price for open-model-x'],
    });
    expect(value.plans).toHaveLength(2);
    expect(JSON.stringify(value)).not.toContain('subagent-coder');
    const lean = await run(catalogue.get('get_check_budget'), ports, { session: false });
    expect((lean as { value: { plans: unknown[] } }).value.plans).toEqual([]);
    fail = true;
    expect(await run(catalogue.get('get_check_budget'), ports, {})).toMatchObject({
      ok: false,
      message: 'The project is gone.',
    });
    expect(calls).toEqual(['proj-1 sess-1', 'proj-1 sess-1', 'proj-1 sess-1']);
  });
});
