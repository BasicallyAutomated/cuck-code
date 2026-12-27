/**
 * @cuckcode/agent-runtime (A2.1): one scripted turn end to end against fake ports and the in-memory tool host, the
 * gate under each mode (the reviewer failing closed), modes never above a ceiling or a parent, and the catalogue.
 */
import { describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  clampMode,
  createRuntime,
  decide,
  inProcessToolHost,
  LEDGER_CONTEXT_KINDS,
  ModeRefused,
  MODES,
  PART_KINDS,
  subagentMode,
  type ActionRequest,
  type AgentSession,
  type ModeCeiling,
  type ReviewerPort,
  type RuntimeEvent,
  type SurfaceProfile,
  type TurnIo,
} from '@cuckcode/agent-runtime';
import { defineTool, defineToolSet, FIND_TOOLS, type StandardSchemaV1 } from '@cuckcode/agent-runtime/tools';
import { done, fakePorts, manualClock, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { AGENT_PART_TYPES } from '../../../src/api/contract/index.ts';
import type { PermissionDecision } from '../../../packages/tool-host/src/protocol/index.ts';

/** A Standard Schema that accepts an object with string fields named `keys`. */
function strings<const K extends string>(...keys: K[]): StandardSchemaV1<Record<K, string>> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value: unknown) {
        if (typeof value !== 'object' || value === null) return { issues: [{ message: 'object' }] };
        const record = value as Readonly<Record<string, unknown>>;
        for (const key of keys) if (typeof record[key] !== 'string') return { issues: [{ message: `${key}: string` }] };
        return { value: record as Record<K, string> };
      },
    },
  };
}

const TEST_PROFILE: SurfaceProfile = { ...CODE_PROFILE, toolFolders: ['host', 'local'], maxStepsPerTurn: 8 };
const CEILING: ModeCeiling = { max: 'auto', reason: 'keys' };

interface Harness {
  readonly io: TurnIo & {
    readonly events: RuntimeEvent[];
    readonly asked: (ActionRequest & { escalation: string | null })[];
  };
  readonly writes: string[];
}

function harness(answer: PermissionDecision = 'allow_once'): Harness {
  const events: RuntimeEvent[] = [];
  const asked: (ActionRequest & { escalation: string | null })[] = [];
  return {
    writes: [],
    io: {
      events,
      asked,
      emit: (event) => events.push(event),
      askPerson: (request, escalation) => {
        asked.push({ ...request, escalation });
        return Promise.resolve(answer);
      },
    },
  };
}

/** A runtime over the memory host with two tool folders: `host` (host-gated fs tools) and `local` (a runtime-gated edit). */
function setup(options: {
  readonly replies: Parameters<typeof scriptedModel>[0];
  readonly reviewer?: ReviewerPort;
  readonly writes?: string[];
}) {
  const host = createMemoryToolHost({ files: { 'README.md': '# Sample\n\nHello world.\n' } });
  const toolHost = inProcessToolHost(host);
  const model = scriptedModel(options.replies);
  const clock = manualClock(1_000);
  const ports = fakePorts({ model, toolHost, clock, reviewer: options.reviewer ?? null });
  const writes = options.writes ?? [];
  const hostTools = defineToolSet('host', ({ ports: p }) => [
    defineTool({
      name: 'fixture_read',
      description: 'Reads a file.',
      input: strings('path'),
      inputJsonSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      readOnly: true,
      effect: 'edit',
      tier: 1,
      gatedBy: 'host',
      target: (input) => input.path,
      async execute(context, input) {
        const result = await p.toolHost?.call(
          { tool: 'fs.read', input: { path: input.path } },
          { signal: context.signal },
        );
        if (!result?.ok) return { ok: false, reason: 'failed', message: 'read failed' };
        return { ok: true, value: result.output.content };
      },
    }),
    defineTool({
      name: 'fixture_write',
      description: 'Writes a whole file.',
      input: strings('path', 'content'),
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'edit',
      tier: 1,
      gatedBy: 'host',
      target: (input) => input.path,
      async execute(context, input) {
        const result = await p.toolHost?.call(
          { tool: 'fs.write', input: { path: input.path, content: input.content } },
          { signal: context.signal },
        );
        if (!result?.ok) return { ok: false, reason: 'refused', message: result?.error.code ?? 'no host' };
        return { ok: true, value: 'written' };
      },
    }),
  ]);
  const localTools = defineToolSet('local', () => [
    defineTool({
      name: 'note',
      description: 'Saves a note (an edit the runtime gates itself).',
      input: strings('text'),
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'edit',
      tier: 1,
      target: (input) => input.text,
      execute(_context, input) {
        writes.push(input.text);
        return Promise.resolve({ ok: true, value: 'noted' });
      },
    }),
    defineTool({
      name: 'request_deploy',
      description: 'Files a deploy card a person decides (a stand-in for the deploy desk tool).',
      input: strings('text'),
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'network',
      tier: 3,
      target: (input) => input.text,
      execute(_context, input) {
        writes.push(`card:${input.text}`);
        return Promise.resolve({ ok: true, value: 'filed' });
      },
    }),
    defineTool({
      name: 'run_build',
      description: 'Runs the build (an execute the runtime gates itself).',
      input: strings(),
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'execute',
      tier: 1,
      target: () => 'build',
      execute() {
        writes.push('build');
        return Promise.resolve({ ok: true, value: 'built' });
      },
    }),
  ]);
  const runtime = createRuntime(ports, TEST_PROFILE, {
    jsonSchemaOf: () => ({ type: 'object' }),
    extraToolSets: [hostTools, localTools],
  });
  return { runtime, ports, model, host, clock, writes };
}

const call = (id: string, name: string, input: unknown) => ({ type: 'tool_use', id, name, input }) as const;

describe('one scripted turn, end to end', () => {
  it('reads a file through the tool host, feeds the result back and ends the turn', async () => {
    const { runtime, ports, model } = setup({
      replies: [
        [
          { type: 'text.delta', text: 'Reading. ' },
          call('t1', 'fixture_read', { path: 'README.md' }),
          done('tool_use'),
        ],
        [{ type: 'text.delta', text: 'It says hello.' }, done('end_turn')],
      ],
    });
    const { io } = harness();
    const session = await runtime.createSession({ projectId: 'p1', title: 'Look', mode: 'ask', ceiling: CEILING });
    const turn = await runtime.runTurn(session.id, 'What does the README say?', io, new AbortController().signal);

    expect(turn.status).toBe('done');
    expect(turn.error).toBeNull();
    expect(turn.steps.map((step) => step.kind)).toEqual(['model', 'tool', 'model']);
    const tool = turn.steps[1];
    expect(tool?.kind === 'tool' && tool.outcome).toEqual({ ok: true, value: '# Sample\n\nHello world.\n' });
    expect(tool?.kind === 'tool' && tool.decision).toBe('host');
    // The second model call got the tool's result, and both calls billed the session's own context.
    const second = model.requests[1];
    expect(second?.messages.at(-1)?.content[0]).toMatchObject({ type: 'tool_result', toolUseId: 't1', isError: false });
    expect(model.requests.map((request) => request.ledger)).toEqual([session.ledger, session.ledger]);
    expect(session.ledger).toEqual({ kind: 'session', projectId: 'p1', sessionId: session.id });
    // Offered: the profile's folders and find_tools, nothing else.
    expect(model.requests[0]?.tools.map((tool) => tool.name).sort()).toEqual(
      [FIND_TOOLS, 'note', 'request_deploy', 'fixture_read', 'run_build', 'fixture_write'].sort(),
    );
    // Each model call says it is waiting for the model, then goes quiet at its first words (../loop/activity.ts).
    expect(
      io.events.map((event) =>
        event.type === 'activity' ? `activity:${event.activity?.kind ?? 'quiet'}` : event.type,
      ),
    ).toEqual([
      'turn.started',
      'activity:model',
      'activity:quiet',
      'text.delta',
      'step',
      'step',
      'activity:model',
      'activity:quiet',
      'text.delta',
      'step',
      'turn.ended',
    ]);
    const stored = await ports.sessions.listTurns(session.id, { limit: 10 });
    expect(stored).toEqual([turn]);
    expect((await ports.sessions.getSession(session.id))?.status).toBe('idle');
  });

  it('a later turn carries the earlier one as history', async () => {
    const { runtime, model } = setup({
      replies: [[{ type: 'text.delta', text: 'one' }, done('end_turn')], [done('end_turn')]],
    });
    const { io } = harness();
    const session = await runtime.createSession({ projectId: 'p1', title: 't', ceiling: CEILING });
    await runtime.runTurn(session.id, 'first', io, new AbortController().signal);
    await runtime.runTurn(session.id, 'second', io, new AbortController().signal);
    expect(model.requests[1]?.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('refuses an unknown tool and bad input back to the model, and a vendor failure fails the turn with its reason', async () => {
    const { runtime } = setup({
      replies: [
        [call('t1', 'nope', {}), call('t2', 'fixture_read', { path: 3 }), done('tool_use')],
        () => {
          throw new Error('vendor down');
        },
      ],
    });
    const { io } = harness();
    const session = await runtime.createSession({ projectId: 'p1', title: 't', ceiling: CEILING });
    const turn = await runtime.runTurn(session.id, 'go', io, new AbortController().signal);
    const outcomes = turn.steps.flatMap((step) => (step.kind === 'tool' ? [step.outcome] : []));
    expect(outcomes.map((outcome) => (outcome.ok ? 'ok' : outcome.reason))).toEqual(['unknown_tool', 'invalid']);
    expect(turn.status).toBe('failed');
    expect(turn.error).toBe('vendor down');
  });

  it('stops at the profile step limit and says so', async () => {
    const loop = [call('t', 'fixture_read', { path: 'README.md' }), done('tool_use')];
    const { runtime } = setup({ replies: Array.from({ length: 8 }, () => loop) });
    const session = await runtime.createSession({ projectId: 'p1', title: 't', ceiling: CEILING });
    const turn = await runtime.runTurn(session.id, 'go', harness().io, new AbortController().signal);
    expect(turn.status).toBe('interrupted');
    expect(turn.error).toContain('used its 8 steps and paused here');
    expect(turn.error).toContain('continue');
  });
});

describe('the gate', () => {
  async function noteIn(
    mode: 'plan' | 'ask' | 'acceptEdits' | 'auto' | 'bypass',
    reviewer?: ReviewerPort,
    answer?: PermissionDecision,
  ) {
    const writes: string[] = [];
    const { runtime } = setup({
      replies: [[call('t1', 'note', { text: 'x' }), done('tool_use')], [done('end_turn')]],
      writes,
      ...(reviewer === undefined ? {} : { reviewer }),
    });
    const h = harness(answer);
    const session = await runtime.createSession({
      projectId: 'p1',
      title: 't',
      mode,
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    const turn = await runtime.runTurn(session.id, 'note it', h.io, new AbortController().signal);
    const step = turn.steps.find((candidate) => candidate.kind === 'tool');
    return { writes, asked: h.io.asked, decision: step?.kind === 'tool' ? step.decision : null };
  }

  it('plan refuses an edit without running it or asking', async () => {
    const result = await noteIn('plan');
    expect(result).toMatchObject({ writes: [], asked: [], decision: 'refused' });
  });

  it('acceptEdits runs an edit; ask asks the person first', async () => {
    expect(await noteIn('acceptEdits')).toMatchObject({ writes: ['x'], asked: [], decision: 'mode' });
    const asked = await noteIn('ask');
    expect(asked.writes).toEqual(['x']);
    expect(asked.decision).toBe('person');
    expect(asked.asked).toMatchObject([{ tool: 'note', effect: 'edit', target: 'x', escalation: null }]);
    expect(await noteIn('ask', undefined, 'deny')).toMatchObject({ writes: [], decision: 'refused' });
  });

  it('a tool that only files a person-only card runs without the tool prompt (ask), and never in plan', async () => {
    async function cardIn(mode: 'plan' | 'ask') {
      const writes: string[] = [];
      const { runtime } = setup({
        replies: [[call('t1', 'request_deploy', { text: 'main' }), done('tool_use')], [done('end_turn')]],
        writes,
      });
      const h = harness();
      const session = await runtime.createSession({
        projectId: 'p1',
        title: 't',
        mode,
        ceiling: { max: 'bypass', reason: 'keys' },
      });
      const turn = await runtime.runTurn(session.id, 'deploy', h.io, new AbortController().signal);
      const step = turn.steps.find((candidate) => candidate.kind === 'tool');
      return { writes, asked: h.io.asked, decision: step?.kind === 'tool' ? step.decision : null };
    }
    expect(await cardIn('ask')).toMatchObject({ writes: ['card:main'], asked: [], decision: 'mode' });
    expect((await cardIn('plan')).writes).toEqual([]);
  });

  it('auto lets the reviewer allow, and escalates to the person when it says so', async () => {
    const allow: ReviewerPort = { review: () => Promise.resolve({ verdict: 'allow' }) };
    expect(await noteIn('auto', allow)).toMatchObject({ writes: ['x'], asked: [], decision: 'reviewer' });
    const odd: ReviewerPort = {
      review: () => Promise.resolve({ verdict: 'escalate', reason: 'writes outside the task' }),
    };
    const escalated = await noteIn('auto', odd);
    expect(escalated.decision).toBe('person');
    expect(escalated.asked[0]?.escalation).toBe('writes outside the task');
  });

  it('auto fails closed: no reviewer, a throw and an unreadable verdict all ask the person', async () => {
    expect((await noteIn('auto')).asked[0]?.escalation).toBe('no reviewer is configured');
    const thrower: ReviewerPort = { review: () => Promise.reject(new Error('boom')) };
    expect((await noteIn('auto', thrower)).asked[0]?.escalation).toBe('the reviewer could not run: boom');
    const garbage = { review: () => Promise.resolve({ verdict: 'yes please' }) } as unknown as ReviewerPort;
    expect((await noteIn('auto', garbage)).asked[0]?.escalation).toBe('unreadable verdict');
  });

  it('auto escalates when the reviewer does not answer in time', async () => {
    const clock = manualClock();
    const silent: ReviewerPort = { review: () => new Promise(() => undefined) };
    const asked: string[] = [];
    const session = { id: 's', mode: 'auto' } as AgentSession;
    const action: ActionRequest = { sessionId: 's', tool: 'note', effect: 'edit', target: 'x', sessionRule: null };
    const pending = decide(
      'auto',
      'edit',
      { session, task: 't', recent: [], action, ledger: { kind: 'project', projectId: 'p' } },
      {
        reviewer: silent,
        clock,
        reviewerTimeoutMs: 5_000,
        askPerson: (escalation) => {
          asked.push(escalation ?? '');
          return Promise.resolve('allow_once');
        },
      },
      new AbortController().signal,
    );
    await Promise.resolve();
    clock.advance(5_000);
    expect(await pending).toMatchObject({ allowed: true, decision: 'person' });
    expect(asked).toEqual(['the reviewer did not answer in time']);
  });

  it("answers the host's own permission requests in auto through the reviewer, once per action", async () => {
    let reviews = 0;
    const reviewer: ReviewerPort = {
      review: () => {
        reviews += 1;
        return Promise.resolve({ verdict: 'allow' });
      },
    };
    const { runtime, host } = setup({
      replies: [
        [call('t1', 'fixture_write', { path: 'a.txt', content: 'hi\n' }), done('tool_use')],
        [done('end_turn')],
      ],
      reviewer,
    });
    const h = harness();
    const session = await runtime.createSession({ projectId: 'p1', title: 't', mode: 'auto', ceiling: CEILING });
    await runtime.setMode(session.id, 'auto', CEILING);
    const turn = await runtime.runTurn(session.id, 'write', h.io, new AbortController().signal);
    const step = turn.steps.find((candidate) => candidate.kind === 'tool');
    expect(step?.kind === 'tool' && step.outcome).toEqual({ ok: true, value: 'written' });
    expect(reviews).toBe(1);
    expect(h.io.asked).toEqual([]);
    const read = await host.call({ id: 'r', tool: 'fs.read', input: { path: 'a.txt' } });
    expect(read.ok && (read.output as { readonly content: string }).content).toBe('hi\n');
  });
});

describe('modes', () => {
  it('orders the five modes and clamps to a ceiling and a parent', () => {
    expect(MODES).toEqual(['plan', 'ask', 'acceptEdits', 'auto', 'bypass']);
    expect(clampMode('bypass', { max: 'auto', reason: 'keys' })).toBe('auto');
    expect(clampMode('plan', { max: 'auto', reason: 'keys' })).toBe('plan');
    expect(subagentMode('acceptEdits', 'auto')).toBe('acceptEdits');
    expect(subagentMode('auto', 'ask')).toBe('ask');
  });

  it('a subagent is never above its parent and bills under its own context', async () => {
    const { runtime } = setup({ replies: [] });
    const parent = await runtime.createSession({ projectId: 'p1', title: 'p', mode: 'acceptEdits', ceiling: CEILING });
    const child = await runtime.createSubagent({
      parent,
      spec: {
        role: 'coder',
        title: 'fix it',
        task: 'fix the bug',
        budget: { maxCostUsd: 1, maxSteps: 20, maxWallMs: null },
        mode: 'bypass',
        lane: null,
        tier: null,
      },
    });
    expect(child.mode).toBe('acceptEdits');
    expect(child.subagent?.mode).toBe('acceptEdits');
    expect(child.ledger).toEqual({ kind: 'subagent', projectId: 'p1', sessionId: parent.id, subagentId: child.id });
    const raised = await runtime.setMode(child.id, 'auto', CEILING);
    expect(raised.mode).toBe('acceptEdits');
  });

  it('a mode switch above the ceiling is refused (A2.4); one within it is passed on to the tool host', async () => {
    const { runtime, host } = setup({ replies: [] });
    const session = await runtime.createSession({ projectId: 'p1', title: 't', ceiling: CEILING });
    await expect(runtime.setMode(session.id, 'bypass', CEILING)).rejects.toBeInstanceOf(ModeRefused);
    const switched = await runtime.setMode(session.id, 'auto', CEILING);
    expect(switched.mode).toBe('auto');
    expect(host.hello().permissionMode).toBe('auto');
  });
});

describe('the catalogue and the contract', () => {
  it('find_tools searches the catalogue and says what is offered', async () => {
    const { runtime } = setup({ replies: [] });
    const find = runtime.catalogue.get(FIND_TOOLS);
    const session = await runtime.createSession({ projectId: 'p1', title: 't', ceiling: CEILING });
    const found = await find?.execute(
      {
        session,
        ports: fakePorts({ model: scriptedModel([]) }),
        ledger: session.ledger,
        signal: new AbortController().signal,
        emitPart: () => undefined,
      },
      { query: 'fixture' },
    );
    expect(found?.ok && (found.value as readonly { name: string }[]).map((tool) => tool.name)).toEqual([
      'fixture_read',
      'fixture_write',
    ]);
    const bad = await find?.input['~standard'].validate({ query: '' });
    expect(bad?.issues).toBeDefined();
  });

  it("the runtime's part kinds are the contract's agent part types", () => {
    expect([...PART_KINDS]).toEqual([...AGENT_PART_TYPES]);
    expect(LEDGER_CONTEXT_KINDS).toEqual(['project', 'session', 'subagent', 'task', 'automationRun', 'reviewerCheck']);
  });

  it('two folders cannot register the same tool name', () => {
    const twice = defineToolSet('dup', () => [
      defineTool({
        name: FIND_TOOLS,
        description: 'x',
        input: strings(),
        inputJsonSchema: {},
        readOnly: true,
        effect: 'edit',
        tier: 1,
        target: () => '',
        execute: () => Promise.resolve({ ok: true, value: null }),
      }),
    ]);
    const ports = fakePorts({ model: scriptedModel([]) });
    expect(() =>
      createRuntime(ports, TEST_PROFILE, { jsonSchemaOf: () => ({}), extraToolSets: [twice, twice] }),
    ).toThrow(/two tools are named/);
  });
});
