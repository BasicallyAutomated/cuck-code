/** The planning folder's tools through a real catalogue and the in-memory tool host (A2.24, A2.25, A2.29). */
import { CODE_PROFILE, inProcessToolHost, offeredInMode, type AgentSession, type Part } from '@cuckcode/agent-runtime';
import { createCatalogue, type AgentToolContext } from '@cuckcode/agent-runtime/tools';
import { fakePorts, manualClock, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../../packages/tool-host/src/memory/index.ts';
import { FIXTURE_FILES } from '../repo-map/fixture.ts';
import { DOC, STEP1, STEP2 } from './fixtures.ts';

const SESSION: AgentSession = {
  id: 'sess',
  projectId: 'proj',
  profile: 'code',
  mode: 'plan',
  parentId: null,
  subagent: null,
  title: 't',
  status: 'running',
  ledger: { kind: 'session', projectId: 'proj', sessionId: 'sess' },
  createdAt: 1,
  updatedAt: 1,
};

function setup() {
  const toolHost = inProcessToolHost(createMemoryToolHost({ files: { ...FIXTURE_FILES } }));
  const ports = fakePorts({ model: scriptedModel([]), toolHost, clock: manualClock(1_000) });
  const catalogue = createCatalogue({ ports, jsonSchemaOf: () => ({}) });
  const parts: Part[] = [];
  const context = (mode: AgentSession['mode'] = 'plan'): AgentToolContext => ({
    session: { ...SESSION, mode },
    ports,
    ledger: SESSION.ledger,
    signal: new AbortController().signal,
    emitPart: (part) => parts.push(part),
  });
  const call = async (name: string, input: unknown, mode: AgentSession['mode'] = 'plan') => {
    const tool = catalogue.get(name);
    if (tool === undefined) throw new Error(`no ${name}`);
    const checked = await tool.input['~standard'].validate(input);
    if (checked.issues !== undefined)
      return {
        ok: false as const,
        reason: 'invalid' as const,
        message: checked.issues.map((i) => i.message).join('; '),
      };
    return tool.execute(context(mode), checked.value);
  };
  return { catalogue, call, parts };
}

describe('what plan mode offers from the real catalogue', () => {
  it('every registered folder: reads, the repo map questions, the plan and the shell, and no other write tool', () => {
    const { catalogue } = setup();
    const all = catalogue.forFolders(CODE_PROFILE.toolFolders);
    const offered = offeredInMode('plan', all);
    // The only tools offered that are not reads: the plan itself, and the shell (2026-12-07: for commands the
    // safe-command classifier proves read-only; ./plan-shell.test.ts).
    expect(
      offered
        .filter((tool) => !tool.readOnly)
        .map((tool) => `${tool.folder}/${tool.name}`)
        .sort(),
    ).toEqual(['planning/submit_plan', 'shell/run_command']);
    expect(offered.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['find_symbol', 'find_tools', 'get_plan', 'repo_impact', 'submit_plan']),
    );
    // Control: the whole catalogue does hold writes (files, shell, ...) and the plan's own bookkeeping, all withheld.
    const withheld = all.filter((tool) => !offered.includes(tool)).map((tool) => tool.name);
    expect(withheld).toEqual(expect.arrayContaining(['record_deviation', 'update_plan_step', 'finish_task']));
    expect(withheld.length).toBeGreaterThan(5);
    expect(offered.every((tool) => tool.readOnly || ['submit_plan', 'run_command'].includes(tool.name))).toBe(true);
  });
});

describe('submit_plan', () => {
  it('stores a critiqued plan, shows it as a to-do list and steps, and says nothing runs before approval', async () => {
    const { call, parts } = setup();
    const result = await call('submit_plan', DOC);
    expect(result).toMatchObject({ ok: true, value: { status: 'critiqued', version: 1, problems: [] } });
    expect(parts.map((part) => part.type)).toEqual(['plan', 'plan_step', 'plan_step']);
    expect(JSON.stringify(result)).toContain('nothing runs before then');
    expect(await call('get_plan', {})).toMatchObject({ ok: true, value: { status: 'critiqued' } });
  });

  it('hands problems back to the planner when a named file is not there, and a second call makes a new version', async () => {
    const { call } = setup();
    const bad = { ...DOC, steps: [{ ...STEP1, files: [{ path: 'packages/core/src/ghost.ts', isNew: false }] }, STEP2] };
    const first = await call('submit_plan', bad);
    expect(first).toMatchObject({ ok: true, value: { status: 'draft' } });
    expect(JSON.stringify(first)).toContain('missing_file');
    const second = await call('submit_plan', DOC);
    expect(second).toMatchObject({ ok: true, value: { status: 'critiqued', version: 2 } });
  });

  it('refuses an invalid document with the rule', async () => {
    const { call } = setup();
    expect(await call('submit_plan', { title: 'x' })).toMatchObject({ ok: false, reason: 'invalid' });
  });
});

describe('the repo map tools', () => {
  it('answers which modules a change touches and finds a symbol, through the sandbox files', async () => {
    const { call } = setup();
    const impact = await call('repo_impact', { paths: ['packages/core/src/util.ts'] });
    expect(impact.ok).toBe(true);
    expect(JSON.stringify(impact)).toContain('apps/web');
    const found = await call('find_symbol', { query: 'computeTotal' });
    expect(found).toMatchObject({ ok: true });
    expect(JSON.stringify(found)).toContain('packages/core/src/index.ts');
  });
});

describe('finish_task', () => {
  it('always reports known unknowns, and says so when it has none', async () => {
    const { call, parts } = setup();
    const result = await call('finish_task', { assumptions: [], openQuestions: [] }, 'acceptEdits');
    expect(result.ok).toBe(true);
    const part = parts.find((p) => p.type === 'known_unknowns');
    expect(part).toBeDefined();
    // No plan and no verifier ran: that is itself a stated unknown, never silence.
    expect(JSON.stringify(part)).toContain('no verifier ran');
  });
});
