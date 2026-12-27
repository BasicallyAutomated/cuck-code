/**
 * `run_command` never blocks the turn on a command that does not end (./foreground.ts; apphost, 2026-11-25: a
 * foreground `node -e "http.createServer(…).listen()"` held the turn until Stop). Against a stand-in tool host whose
 * background processes are scripted: a server still running past the grace is left running and answered
 * `still_running`; a quick command answers its exit and output; Stop kills it; its output streams onto the turn as a
 * `command` card that updates in place. The negative control is the old road (one blocking `cmd.run`).
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { CallEvent } from '@cuckcode/tool-host/protocol';
import type { AgentToolContext } from '../types.ts';
import { foregroundSeams, FOREGROUND_GRACE_MS, runForeground } from './foreground.ts';
import { toolset } from './index.ts';

interface Proc {
  output: string;
  state: 'running' | 'exited' | 'killed';
  exitCode: number | null;
}

/** A tool host whose processes are scripted: `script(command)` says what each prints and whether it ends. */
function host(script: (command: string, proc: Proc) => void, cmdRun?: () => Promise<unknown>) {
  const procs = new Map<string, Proc>();
  const calls: string[] = [];
  let n = 0;
  const port = {
    hello: () => Promise.resolve({ tools: ['cmd.run', 'proc.spawn', 'proc.read', 'proc.kill'] }),
    call: (call: { tool: string; input: Record<string, unknown> }, options: { onEvent?: (e: CallEvent) => void }) => {
      calls.push(call.tool);
      switch (call.tool) {
        case 'proc.spawn': {
          n += 1;
          const proc: Proc = { output: '', state: 'running', exitCode: null };
          procs.set(`p${String(n)}`, proc);
          script(String(call.input['command']), proc);
          return Promise.resolve({ ok: true, output: { procId: `p${String(n)}`, pid: 1, startedAt: 0 } });
        }
        case 'proc.read': {
          const proc = procs.get(String(call.input['procId']));
          if (proc === undefined) return Promise.resolve({ ok: false, error: { code: 'not_found', message: 'no' } });
          const offset = Number(call.input['offset'] ?? 0);
          const data = proc.output.slice(offset);
          return Promise.resolve({
            ok: true,
            output: {
              procId: call.input['procId'],
              data,
              offset,
              nextOffset: proc.output.length,
              dropped: 0,
              state: proc.state,
              exitCode: proc.exitCode,
            },
          });
        }
        case 'proc.kill': {
          const proc = procs.get(String(call.input['procId']));
          if (proc !== undefined) proc.state = 'killed';
          return Promise.resolve({ ok: true, output: { procId: call.input['procId'], state: 'killed' } });
        }
        case 'cmd.run':
          options.onEvent?.({ kind: 'output', stream: 'stdout', data: 'streamed\n' });
          return (cmdRun ?? (() => new Promise(() => undefined)))();
        default:
          return Promise.resolve({ ok: false, error: { code: 'unsupported', message: call.tool } });
      }
    },
  };
  return { port, procs, calls };
}

function contextOf(port: unknown, signal: AbortSignal = new AbortController().signal) {
  const parts: { id: string; status: string; output: string; durationMs: number }[] = [];
  const context = {
    session: { id: 's1', projectId: 'p1' },
    ports: { toolHost: port },
    signal,
    emitPart: (part: { id: string; status: string; output: string; durationMs: number }) => parts.push(part),
  } as unknown as AgentToolContext;
  return { context, parts };
}

describe('run_command in the foreground', () => {
  afterEach(() => {
    foregroundSeams.graceMs = () => FOREGROUND_GRACE_MS;
    foregroundSeams.follow = () => true;
  });

  it('a server still running past the grace is left running and answered still_running, not waited for', async () => {
    foregroundSeams.graceMs = () => 400;
    const { port, procs } = host((_command, proc) => {
      proc.output = 'listening on 8080\n';
    });
    const { context, parts } = contextOf(port);
    const started = Date.now();
    const answer = await runForeground(context, { command: 'node -e "http.createServer().listen(8080)"' });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(answer).toMatchObject({
      ok: true,
      value: { still_running: true, processId: 'p1', outputSoFar: 'listening on 8080\n' },
    });
    // It keeps running (as background: true would have started it).
    expect(procs.get('p1')?.state).toBe('running');
    // The card went out at once and again with the output, under one id; it is still running.
    expect(new Set(parts.map((part) => part.id)).size).toBe(1);
    expect(parts.at(-1)).toMatchObject({ status: 'running', output: 'listening on 8080\n' });
  });

  it('negative control: the old road (one cmd.run) blocks on the same server', async () => {
    foregroundSeams.follow = () => false;
    const { port } = host(() => undefined);
    const { context } = contextOf(port);
    let settled = false;
    void runForeground(context, { command: 'node -e "listen()"' }).then(() => (settled = true));
    await new Promise((done) => setTimeout(done, 1_000));
    expect(settled).toBe(false);
  });

  it('a command that ends within the grace answers its exit code and output, and its card ends', async () => {
    const { port } = host((_command, proc) => {
      proc.output = 'done\n';
      setTimeout(() => {
        proc.state = 'exited';
        proc.exitCode = 3;
      }, 100);
    });
    const { context, parts } = contextOf(port);
    const answer = await runForeground(context, { command: 'make' });
    expect(answer).toMatchObject({ ok: true, value: { exitCode: 3, stdout: 'done\n', termination: 'exit' } });
    expect(parts.at(-1)).toMatchObject({ status: 'failed', output: 'done\n' });
  });

  it('Stop kills it and answers cancelled_by_person at once', async () => {
    const { port, procs } = host(() => undefined);
    const stop = new AbortController();
    const { context, parts } = contextOf(port, stop.signal);
    const running = runForeground(context, { command: 'sleep 1000' });
    await new Promise((done) => setTimeout(done, 100));
    const started = Date.now();
    stop.abort();
    expect(await running).toMatchObject({ ok: false, reason: 'cancelled_by_person' });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(procs.get('p1')?.state).toBe('killed');
    expect(parts.at(-1)).toMatchObject({ status: 'cancelled' });
  });

  it('with a timeout of its own it is one cmd.run, its output streamed onto the card', async () => {
    const { port, calls } = host(
      () => undefined,
      () =>
        Promise.resolve({
          ok: true,
          output: {
            exitCode: 0,
            signal: null,
            termination: 'exit',
            stdout: 'streamed\n',
            stderr: '',
            truncated: false,
            durationMs: 5,
          },
        }),
    );
    const { context, parts } = contextOf(port);
    const answer = await runForeground(context, { command: 'pnpm build', timeout_ms: 300_000 });
    expect(answer).toMatchObject({ ok: true, value: { exitCode: 0 } });
    expect(calls).toEqual(['cmd.run']);
    expect(parts.at(-1)).toMatchObject({ status: 'succeeded', output: 'streamed\n' });
  });
});

describe('run_command with background: true (2026-11-26: `python3 -m http.server` exited 127 unseen)', () => {
  const runCommand = async (port: unknown) => {
    const { context } = contextOf(port);
    const tool = toolset
      .create({ ports: context.ports, jsonSchemaOf: () => ({}) })
      .find((each) => each.name === 'run_command');
    if (tool === undefined) throw new Error('no run_command');
    return tool.execute(context, { command: 'python3 -m http.server 8000', background: true });
  };

  it('a command that dies at once says so, with its exit code and output', async () => {
    const { port } = host((_command, proc) => {
      proc.output = 'sh: python3: not found\n';
      proc.state = 'exited';
      proc.exitCode = 127;
    });
    const answer = await runCommand(port);
    expect(answer).toMatchObject({ ok: false, reason: 'failed' });
    expect((answer as { message: string }).message).toContain('exit code 127');
    expect((answer as { message: string }).message).toContain('python3: not found');
  });

  it('negative control: one still alive after the second is reported running, with its output so far', async () => {
    const { port } = host((_command, proc) => {
      proc.output = 'Serving HTTP on 0.0.0.0 port 8000\n';
    });
    const answer = await runCommand(port);
    expect(answer).toMatchObject({
      ok: true,
      value: { processId: 'p1', outputSoFar: 'Serving HTTP on 0.0.0.0 port 8000\n' },
    });
  });
});
