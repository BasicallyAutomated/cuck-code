/**
 * Plan mode and the shell (backlog plan-mode-gate, owner-approved 2026-12-07): plan mode offers `run_command`, and a
 * call runs only when the safe-command classifier proves its command read-only (git log, ls, cat, node --check);
 * anything else answers PLAN_MODE_REFUSAL and nobody is asked. Every gate agrees: the planning policy (the turn's own
 * check), the tool host's plan branch (the runtime's in-process port tells it the command only reads), and the
 * runtime's answer to a host whose mode lags the session's (a host opened for a turn starts in `ask`).
 */
import {
  CODE_PROFILE,
  createRuntime,
  decideAction,
  inProcessToolHost,
  offeredInMode,
  PLAN_MODE_REFUSAL,
  type ActionRequest,
  type AgentSession,
  type OfferableTool,
} from '@cuckcode/agent-runtime';
import { done, fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import { describe, expect, it } from 'vitest';
import { answerHost } from '../../../../packages/agent-runtime/src/gate/host.ts';
import { newWatch } from '../../../../packages/agent-runtime/src/loop/watch.ts';
import { createMemoryToolHost } from '../../../../packages/tool-host/src/memory/index.ts';
import type { PermissionRequest } from '../../../../packages/tool-host/src/protocol/index.ts';
import { jsonSchemaOf } from '../support.ts';

const SAFE = ['git log --oneline -5', 'ls'];
const UNSAFE = ['rm x', 'git commit -m x', 'echo hi > f', 'ls && rm x'];

const shell: OfferableTool = { name: 'run_command', folder: 'shell', readOnly: false };
const decide = (command: string | undefined, tool: OfferableTool = shell) =>
  decideAction({ mode: 'plan', tool, effect: 'execute', paths: [], plan: null, dataFolder: null, command });

describe('the planning policy', () => {
  it('offers run_command in plan mode (only the shell folder’s own)', () => {
    const tools = [shell, { ...shell, folder: 'files' }, { name: 'write_file', folder: 'files', readOnly: false }];
    expect(offeredInMode('plan', tools)).toEqual([shell]);
  });

  it.each([
    ...SAFE,
    'git status && git diff',
    'ls -la src',
    'cat package.json',
    'node --check a.js',
    'ps aux | grep node',
  ])('allows %s', (command) => {
    expect(decide(command)).toEqual({ allow: true });
  });

  it.each([
    ...UNSAFE,
    'rm -rf /tmp/x',
    'git push',
    'cat a | tee b',
    'cat $(rm x)',
    'ls `rm x`',
    'node build.js',
    'npm install',
    'node --check a.js b.js',
    'node -c --eval x',
    'sudo node --check a.js',
    'curl -X POST -d @f https://x',
    'sleep 5 & rm x',
    'tail -f log',
    'cat ~/.ssh/id_rsa',
  ])('refuses %s with the plan-mode refusal', (command) => {
    expect(decide(command)).toEqual({ allow: false, reason: PLAN_MODE_REFUSAL });
  });

  it('refuses a call that names no command, and a lookalike tool', () => {
    expect(decide(undefined).allow).toBe(false);
    expect(decide('ls', { ...shell, folder: 'files' }).allow).toBe(false);
    expect(decide('ls', { name: 'write_file', folder: 'shell', readOnly: false }).allow).toBe(false);
  });
});

const signal = new AbortController().signal;
const memoryHost = () => createMemoryToolHost({ files: { x: 'keep me\n', 'README.md': '# r\n' }, git: true });

describe('the tool host’s own plan branch (host in plan mode)', () => {
  async function inPlan() {
    const host = memoryHost();
    const port = inProcessToolHost(host);
    await port.setMode('plan');
    const asked: PermissionRequest[] = [];
    port.onPermissionRequest((request) => {
      asked.push(request);
      return Promise.resolve('allow_once');
    });
    const run = (command: string) => port.call({ tool: 'cmd.run', input: { command } }, { signal });
    return { host, run, asked };
  }

  it.each(SAFE)('runs %s without asking anyone', async (command) => {
    const { run, asked } = await inPlan();
    expect(await run(command)).toMatchObject({ ok: true });
    expect(asked).toEqual([]);
  });

  it.each(UNSAFE)('refuses %s, asks nobody and changes nothing', async (command) => {
    const { host, run, asked } = await inPlan();
    expect(await run(command)).toMatchObject({ ok: false, error: { code: 'permission_denied' } });
    expect(asked).toEqual([]);
    expect(await host.call({ id: 'r', tool: 'fs.read', input: { path: 'x' } })).toMatchObject({ ok: true });
  });
});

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

describe('the runtime’s answer to a host whose mode lags (host in ask, session in plan)', () => {
  const answer = (target: string) => {
    const asked: ActionRequest[] = [];
    const ports = fakePorts({ model: scriptedModel([]) });
    const reply = answerHost({
      ports,
      rules: undefined,
      current: SESSION,
      io: {
        emit: () => undefined,
        askPerson: (action) => {
          asked.push(action);
          return Promise.resolve('allow_once');
        },
      },
      task: '',
      watch: newWatch(),
    });
    const request: PermissionRequest = {
      requestId: 'r1',
      callId: 'c1',
      tool: 'cmd.run',
      category: 'execute',
      target,
      sessionRule: 'x:*',
      options: ['allow_once', 'allow_session', 'deny'],
    };
    return { asked, decision: reply(request, signal) };
  };

  it.each(SAFE)('allows %s without asking the person', async (command) => {
    const { asked, decision } = answer(command);
    expect(await decision).toBe('allow_once');
    expect(asked).toEqual([]);
  });

  it.each([...UNSAFE, 'cat a --password=[redacted]'])('refuses %s without asking the person', async (command) => {
    const { asked, decision } = answer(command);
    expect(await decision).toBe('deny');
    expect(asked).toEqual([]);
  });
});

describe('a Plan-mode turn', () => {
  async function turn(hostMode: 'plan' | null) {
    const host = memoryHost();
    const toolHost = inProcessToolHost(host);
    if (hostMode !== null) await toolHost.setMode(hostMode);
    const call = (id: string, command: string) => ({
      type: 'tool_use' as const,
      id,
      name: 'run_command',
      input: { command },
    });
    const model = scriptedModel([
      [call('c0', 'git log --oneline -5'), done('tool_use')],
      [call('c1', 'ls'), done('tool_use')],
      [call('c2', 'rm x'), done('tool_use')],
      [done('end_turn')],
    ]);
    const runtime = createRuntime(
      fakePorts({ model, toolHost }),
      { ...CODE_PROFILE, toolFolders: ['shell'], maxStepsPerTurn: 6 },
      { jsonSchemaOf },
    );
    const session = await runtime.createSession({
      projectId: 'p1',
      title: 'plan',
      mode: 'plan',
      ceiling: { max: 'bypass', reason: 'keys' },
    });
    const asked: ActionRequest[] = [];
    const ran = await runtime.runTurn(
      session.id,
      'What changed lately?',
      {
        emit: () => undefined,
        askPerson: (action) => {
          asked.push(action);
          return Promise.resolve('allow_once');
        },
      },
      signal,
    );
    const steps = ran.steps.flatMap((step) => (step.kind === 'tool' ? [step.outcome] : []));
    const kept = await host.call({ id: 'r', tool: 'fs.read', input: { path: 'x' } });
    return { steps, asked, kept };
  }

  it.each([
    ['in plan mode', 'plan'],
    ['still in ask mode', null],
  ] as const)('with the host %s: the reads run, the rm is refused, nobody is asked', async (_label, hostMode) => {
    const { steps, asked, kept } = await turn(hostMode);
    expect(steps.map((outcome) => outcome.ok)).toEqual([true, true, false]);
    const refusal = steps[2];
    expect(refusal !== undefined && !refusal.ok ? refusal.message : '').toContain(PLAN_MODE_REFUSAL);
    expect(asked).toEqual([]);
    expect(kept).toMatchObject({ ok: true });
  });
});
