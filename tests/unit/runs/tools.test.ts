/**
 * start_test_run and get_test_run (A4.3): start is a NON-READ tool, so the runtime's gate decides it — in `auto` the
 * reviewer, and an escalation the person — before the host is ever asked; get is a read. Without a lease (the
 * person's level on a role's machine) the host refuses and the tool says so. Malformed roles never reach the host.
 */
import { describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime, type ReviewerPort } from '@cuckcode/agent-runtime';
import {
  createRunsToolSet,
  type AnyAgentTool,
  type AgentToolContext,
  type RunsAccess,
} from '@cuckcode/agent-runtime/tools';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { PermissionDecision } from '../../../packages/tool-host/src/protocol/index.ts';

const LISTING = { id: 'run-1', name: 'lobby', state: 'starting', roles: [], edges: [], artifacts: [], events: [] };

const ROLES = [
  { name: 'server', command: 'node server.js', port: 7000, until: 'teardown', ready_command: 'test -e up' },
  { name: 'client', command: 'node client.js', order: 1, machine_id: 'm1', level: 'direct', workdir: '/w' },
];

function access(refuse: string | null = null): RunsAccess & { readonly started: unknown[] } {
  const started: unknown[] = [];
  return {
    started,
    start(request) {
      started.push(request);
      return Promise.resolve(refuse === null ? { ok: true, run: LISTING } : { ok: false, reason: refuse });
    },
    get: (sessionId, runId) => Promise.resolve(sessionId === 'session-1' && runId === 'run-1' ? LISTING : null),
  };
}

function toolsOf(port: RunsAccess): Map<string, AnyAgentTool> {
  const set = createRunsToolSet(port).create({ ports: {} as never, jsonSchemaOf: () => ({}) });
  return new Map(set.map((tool) => [tool.name, tool]));
}

const context = {
  session: { id: 'session-1', projectId: 'project-1' },
  signal: new AbortController().signal,
  emitPart: () => undefined,
} as unknown as AgentToolContext;

async function call(tool: AnyAgentTool | undefined, input: unknown): Promise<unknown> {
  if (tool === undefined) throw new Error('no tool');
  const parsed = await tool.input['~standard'].validate(input);
  if ('issues' in parsed && parsed.issues !== undefined) return { invalid: parsed.issues.map((i) => i.message) };
  return tool.execute(context, (parsed as { value: unknown }).value);
}

describe('the runs tools', () => {
  it('start is a non-read that reaches the host with the parsed roles; get is a read of this session only', async () => {
    const port = access();
    const tools = toolsOf(port);
    expect(tools.get('start_test_run')?.readOnly).toBe(false);
    expect(tools.get('start_test_run')?.effect).toBe('execute');
    expect(tools.get('get_test_run')?.readOnly).toBe(true);
    expect(await call(tools.get('start_test_run'), { name: 'lobby', roles: ROLES, timeout_seconds: 60 })).toEqual({
      ok: true,
      value: LISTING,
    });
    expect(port.started).toEqual([
      {
        sessionId: 'session-1',
        projectId: 'project-1',
        name: 'lobby',
        timeoutSeconds: 60,
        roles: [
          {
            name: 'server',
            machineId: null,
            level: 'sandbox',
            workdir: null,
            command: 'node server.js',
            order: 0,
            readiness: { kind: 'command', command: 'test -e up' },
            port: 7000,
            until: 'teardown',
            artifacts: [],
          },
          {
            name: 'client',
            machineId: 'm1',
            level: 'direct',
            workdir: '/w',
            command: 'node client.js',
            order: 1,
            readiness: { kind: 'none' },
            port: null,
            until: 'exit',
            artifacts: [],
          },
        ],
      },
    ]);
    expect(await call(tools.get('get_test_run'), { run_id: 'run-1' })).toEqual({ ok: true, value: LISTING });
    expect(await call(tools.get('get_test_run'), { run_id: 'run-9' })).toMatchObject({ ok: false, reason: 'gap' });
  });

  it('refused without a lease: the host’s refusal is the answer', async () => {
    const tools = toolsOf(access('client: no lease — you may use that machine up to none (no_rule), not direct.'));
    expect(await call(tools.get('start_test_run'), { name: 'lobby', roles: ROLES, timeout_seconds: 60 })).toEqual({
      ok: false,
      reason: 'refused',
      message: 'client: no lease — you may use that machine up to none (no_rule), not direct.',
    });
  });

  it('malformed roles never reach the host', async () => {
    const port = access();
    const tools = toolsOf(port);
    for (const roles of [
      [],
      [{ name: 'Bad Name', command: 'x' }],
      [{ name: 'a', command: 'x', level: 'full' }],
      [{ name: 'a', command: 'x', extra: 1 }],
    ]) {
      expect(await call(tools.get('start_test_run'), { name: 'r', roles, timeout_seconds: 60 })).toMatchObject({
        ok: false,
        reason: 'invalid',
      });
    }
    expect(port.started).toEqual([]);
  });
});

describe('start_test_run through the gate', () => {
  async function turnIn(mode: 'auto' | 'ask', reviewer: ReviewerPort | null, answer: PermissionDecision) {
    const port = access();
    const model = scriptedModel([
      [
        {
          type: 'tool_use',
          id: 't1',
          name: 'start_test_run',
          input: { name: 'lobby', roles: ROLES, timeout_seconds: 60 },
        },
        done('tool_use'),
      ],
      [done('end_turn')],
    ]);
    const ports = fakePorts({ model, reviewer });
    const runtime = createRuntime(
      ports,
      { ...CODE_PROFILE, toolFolders: [] },
      {
        jsonSchemaOf: () => ({ type: 'object' }),
        extraToolSets: [createRunsToolSet(port)],
      },
    );
    const asked: (string | null)[] = [];
    const session = await runtime.createSession({
      projectId: 'p1',
      title: 't',
      mode,
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    await runtime.runTurn(
      session.id,
      'run the lobby test',
      {
        emit: () => undefined,
        askPerson: (_request, escalation) => {
          asked.push(escalation);
          return Promise.resolve(answer);
        },
      },
      new AbortController().signal,
    );
    return { started: port.started.length, asked };
  }

  it('auto: the reviewer allows it, and it runs without asking', async () => {
    const allow: ReviewerPort = { review: () => Promise.resolve({ verdict: 'allow' }) };
    expect(await turnIn('auto', allow, 'deny')).toEqual({ started: 1, asked: [] });
  });

  it('auto: the reviewer escalates, the person refuses, and the host is never asked', async () => {
    const odd: ReviewerPort = { review: () => Promise.resolve({ verdict: 'escalate', reason: 'starts machines' }) };
    expect(await turnIn('auto', odd, 'deny')).toEqual({ started: 0, asked: ['starts machines'] });
  });

  it('auto with no reviewer fails closed to the person; ask always asks', async () => {
    expect(await turnIn('auto', null, 'deny')).toEqual({ started: 0, asked: ['no reviewer is configured'] });
    expect(await turnIn('ask', null, 'allow_once')).toEqual({ started: 1, asked: [null] });
  });
});
