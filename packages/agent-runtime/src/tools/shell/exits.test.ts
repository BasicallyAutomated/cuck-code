/**
 * Exit notices (backlog no-event-completion-signal): a background process the session started that ends is told at
 * the next step boundary as one line, "process <id> (<command>) exited <code>", without the agent asking; once, and
 * not at all when the agent already saw it end. Over the memory tool host.
 */
import { describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '@cuckcode/tool-host/memory';
import type { ToolHostPort } from '../../ports.ts';
import type { AgentSession } from '../../types.ts';
import type { AgentToolContext } from '../types.ts';
import { withProcessExits } from './exits.ts';
import { toolset } from './index.ts';

let sessions = 0;

function setup() {
  const host = createMemoryToolHost({ permissions: { mode: 'bypass', allowBypass: true } });
  let ids = 0;
  const port = {
    hello: () => Promise.resolve(host.hello()),
    call: (call: { tool: string; input: unknown }, options: { signal: AbortSignal }) => {
      ids += 1;
      return host.call({ id: `c${String(ids)}`, ...call }, { signal: options.signal });
    },
  } as unknown as ToolHostPort;
  sessions += 1;
  const session = { id: `s${String(sessions)}`, projectId: 'p1' } as AgentSession;
  const context = {
    session,
    ports: { toolHost: port },
    signal: new AbortController().signal,
    emitPart: () => undefined,
  } as unknown as AgentToolContext;
  const tools = toolset.create({} as never);
  const run = async (name: string, input: unknown) => {
    const tool = tools.find((candidate) => candidate.name === name);
    if (tool === undefined) throw new Error(`no ${name}`);
    return (await tool.execute(context, input)) as { ok: boolean; value?: Record<string, unknown> };
  };
  /** Blocks until the process has ended, without telling the session (the host's own wait). */
  const ended = async (procId: string) => {
    await host.call({ id: `w${procId}`, tool: 'proc.wait', input: { procId, timeoutMs: 10_000 } });
  };
  const boundary = (inner?: Parameters<typeof withProcessExits>[1]) => {
    const fn = withProcessExits(port, inner);
    return () => fn(session, new AbortController().signal, []);
  };
  return { run, ended, boundary };
}

async function startedInBackground(run: ReturnType<typeof setup>['run'], command: string): Promise<string> {
  const started = await run('run_command', { command, background: true });
  expect(started.ok).toBe(true);
  return String(started.value?.['processId']);
}

describe('exit notices at the step boundary', () => {
  it('tells the exit of a background process once, with its id, command and exit code', async () => {
    const { run, ended, boundary } = setup();
    const id = await startedInBackground(run, 'sleep 1.3; exit 4');
    const next = boundary();
    expect(await next()).toEqual([]);
    await ended(id);
    const told = await next();
    expect(told).toHaveLength(1);
    expect(told[0]).toContain(`process ${id} (sleep 1.3; exit 4) exited 4`);
    expect(await next()).toEqual([]);
  }, 15_000);

  it('says nothing of an exit the agent already saw with wait_for_process', async () => {
    const { run, boundary } = setup();
    const id = await startedInBackground(run, 'sleep 1.3');
    const waited = await run('wait_for_process', { process_id: id, timeout_ms: 10_000 });
    expect(waited.value?.['reason']).toBe('exited');
    expect(await boundary()()).toEqual([]);
  }, 15_000);

  it('says nothing of a process the agent killed', async () => {
    const { run, boundary } = setup();
    const id = await startedInBackground(run, 'sleep 30');
    await run('kill_process', { process_id: id });
    expect(await boundary()()).toEqual([]);
  }, 15_000);

  it('keeps what the host hands over, and still tells the exit when the host boundary fails', async () => {
    const { run, ended, boundary } = setup();
    const id = await startedInBackground(run, 'sleep 1.3');
    await ended(id);
    const told = await boundary(() => Promise.reject(new Error('inbox down')))();
    expect(told).toHaveLength(1);
    expect(told[0]).toContain(`process ${id} (sleep 1.3) exited 0`);
    expect(await boundary(() => Promise.resolve(['a peer message']))()).toEqual(['a peer message']);
  }, 15_000);
});
