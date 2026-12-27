/**
 * Claude Code's permission mode is its own (2026-12-01): driven through the run's real permission bridge the way
 * the `claude` binary calls it, and a stand-in process that keeps every stdin line:
 *
 *  - an approved plan (`ExitPlanMode`) answers `{"behavior":"allow","updatedInput":…,"updatedPermissions":[{"type":
 *    "setMode","mode":<the chat's mode, Claude Code's name>,"destination":"session"}]}` (the SDK's `PermissionResult`),
 *    so Claude Code goes on in the chat's mode, not its `default`; a chat in Plan goes back to the mode it had before
 *    Plan, else Ask (`default`);
 *  - a mode change while the run works is written to its stdin at once as Claude Code's `set_permission_mode` control
 *    request; while a plan card waits, the plan's answer carries it instead.
 *
 * Negative control: on main, the plan's answer carried no `updatedPermissions` (Claude Code fell to `default`:
 * 2026-12-01, a card for every Edit and `ls`), and the engine had no `setMode`.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';
import type { EngineEvent, EngineStart, Mode } from '@cuckcode/agent-runtime';
import { ClaudeCodeEngine, PLAN_TOOL, type SpawnFn } from './claude-code.ts';
import { GATE_SERVER, GATE_TOOL } from './permission-bridge.ts';

const dirs: string[] = [];
afterAll(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const PLAN = { plan: '# Plan\n\n1. Move tracks to JSON' };

/** A run of the real adapter started in `mode`, around a process that writes each stdin line to `stdin.jsonl`. */
async function startRun(mode: Mode) {
  const home = await mkdtemp(join(tmpdir(), 'claude-mode-'));
  dirs.push(home);
  const stdinFile = join(home, 'stdin.jsonl');
  let args: readonly string[] = [];
  const fake: SpawnFn = (_command, given, options) => {
    args = given;
    const keep = `const fs=require('fs');process.stdin.on('data',(d)=>fs.appendFileSync(${JSON.stringify(stdinFile)},d));setTimeout(()=>{},20000);`;
    return spawn(process.execPath, ['-e', keep], { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
  };
  const engine = new ClaudeCodeEngine({
    binary: 'claude',
    signIns: {
      signIn: (accountId) => Promise.resolve({ kind: 'claude-config', accountId, configDir: home, homeDir: home }),
    },
    spawn: fake,
  });
  const request: EngineStart = {
    engine: 'claude-code',
    sessionId: 's1',
    root: home,
    mode,
    accountId: 'a1',
    modelId: null,
    ledger: { kind: 'session', sessionId: 's1' } as unknown as EngineStart['ledger'],
    resumeId: null,
  };
  const handle = await engine.start(request, new AbortController().signal);
  const config = JSON.parse(await readFile(args[args.indexOf('--mcp-config') + 1] ?? '', 'utf8')) as {
    mcpServers: Record<string, { url: string; headers: Record<string, string> }>;
  };
  const gate = config.mcpServers[GATE_SERVER];
  if (gate === undefined) throw new Error('no gate in the run config');
  const iterator = handle.events[Symbol.asyncIterator]();
  /** What Claude Code's permission-prompt call answers (the gate's JSON text, whole). */
  const ask = async (tool: string, input: unknown): Promise<Record<string, unknown>> => {
    const res = await fetch(gate.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...gate.headers },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: GATE_TOOL, arguments: { tool_name: tool, input } },
      }),
    });
    const body = (await res.json()) as { result: { content: { text: string }[] } };
    return JSON.parse(body.result.content[0]?.text ?? '{}') as Record<string, unknown>;
  };
  const card = async (): Promise<string> => {
    for (;;) {
      const step = await iterator.next();
      if (step.done === true) throw new Error('the run ended before a permission event');
      const event: EngineEvent = step.value;
      if (event.type === 'permission') return event.requestId;
    }
  };
  /** Every line the process got on stdin so far (after a moment for the pipe). */
  const stdin = async (): Promise<unknown[]> => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    if (!existsSync(stdinFile)) return [];
    return (await readFile(stdinFile, 'utf8'))
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as unknown);
  };
  /** Asks to leave plan mode, waits for its card, then the person approves (`between` runs while the card waits). */
  const approvePlan = async (between?: () => Promise<void>): Promise<Record<string, unknown>> => {
    const answered = ask(PLAN_TOOL, PLAN);
    const requestId = await card();
    await between?.();
    await engine.answer(handle, requestId, 'allow_once');
    return answered;
  };
  const stop = () => engine.stop(handle, { force: true }).catch(() => undefined);
  return { engine, handle, ask, card, stdin, approvePlan, stop };
}

const setMode = (mode: string) => ({
  type: 'control_request',
  request_id: expect.any(String) as unknown,
  request: { subtype: 'set_permission_mode', mode },
});
const leftFor = (mode: string) => ({
  behavior: 'allow',
  updatedInput: PLAN,
  updatedPermissions: [{ type: 'setMode', mode, destination: 'session' }],
});

describe('an approved plan sets the mode Claude Code goes on in', () => {
  it('the chat’s own mode (a chat in Auto whose Claude Code planned on its own): setMode auto', async () => {
    const run = await startRun('auto');
    try {
      expect(await run.approvePlan()).toEqual(leftFor('auto'));
    } finally {
      await run.stop();
    }
  });

  it('a chat put in Plan while it runs: the mode it had before (acceptEdits)', async () => {
    const run = await startRun('acceptEdits');
    try {
      await run.engine.setMode(run.handle, 'plan');
      expect(await run.approvePlan()).toEqual(leftFor('acceptEdits'));
    } finally {
      await run.stop();
    }
  });

  it('a run started in Plan, nothing known before it: Claude Code’s default (Ask)', async () => {
    const run = await startRun('plan');
    try {
      expect(await run.approvePlan()).toEqual(leftFor('default'));
    } finally {
      await run.stop();
    }
  });

  it('a switch while the plan card waits is carried by the plan’s answer, nothing written under the card', async () => {
    const run = await startRun('plan');
    try {
      const answer = await run.approvePlan(async () => {
        await run.engine.setMode(run.handle, 'auto');
        expect(await run.stdin()).toEqual([]);
      });
      expect(answer).toEqual(leftFor('auto'));
      // The answer carried it: no control request after it either.
      expect((await run.stdin()).filter((line) => (line as { type?: string }).type === 'control_request')).toEqual([]);
    } finally {
      await run.stop();
    }
  });

  it('an ordinary allow sets no mode', async () => {
    const run = await startRun('ask');
    try {
      const answered = run.ask('Bash', { command: 'npm test' });
      await run.engine.answer(run.handle, await run.card(), 'allow_once');
      expect(await answered).toEqual({ behavior: 'allow', updatedInput: { command: 'npm test' } });
    } finally {
      await run.stop();
    }
  });
});

describe('a mode change while the run works', () => {
  it('is written to the running process at once as set_permission_mode, in Claude Code’s names', async () => {
    const run = await startRun('ask');
    try {
      await run.engine.setMode(run.handle, 'auto');
      expect(await run.stdin()).toEqual([setMode('auto')]);
      // The same mode again sends nothing; the next one is sent by its Claude Code name.
      await run.engine.setMode(run.handle, 'auto');
      await run.engine.setMode(run.handle, 'bypass');
      expect(await run.stdin()).toEqual([setMode('auto'), setMode('bypassPermissions')]);
    } finally {
      await run.stop();
    }
  });
});
