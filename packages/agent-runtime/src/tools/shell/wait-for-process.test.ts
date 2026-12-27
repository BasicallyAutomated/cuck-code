/**
 * `wait_for_process` (backlog blind-poll-sleeps, no-event-completion): the agent waits for a background process with
 * one call that returns at its exit, at a matching line or at a timeout, instead of sleep commands and repeated
 * read_process_output calls. Over the memory tool host, whose `proc.wait` the process's own output and exit wake.
 */
import { describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '@cuckcode/tool-host/memory';
import type { AgentToolContext } from '../types.ts';
import { toolset } from './index.ts';

function setup() {
  const host = createMemoryToolHost({ permissions: { mode: 'bypass', allowBypass: true } });
  let ids = 0;
  const port = {
    hello: () => Promise.resolve(host.hello()),
    call: (call: { tool: string; input: unknown }, options: { signal: AbortSignal }) => {
      ids += 1;
      return host.call({ id: `c${String(ids)}`, ...call }, { signal: options.signal });
    },
  };
  const context = {
    session: { id: 's1', projectId: 'p1' },
    ports: { toolHost: port },
    signal: new AbortController().signal,
    emitPart: () => undefined,
  } as unknown as AgentToolContext;
  const tool = toolset.create({} as never).find((candidate) => candidate.name === 'wait_for_process');
  if (tool === undefined) throw new Error('wait_for_process is not in the shell folder');
  const spawn = async (command: string): Promise<string> => {
    const spawned = await host.call({ id: `s${command}`, tool: 'proc.spawn', input: { command } });
    if (!spawned.ok) throw new Error(spawned.error.message);
    return (spawned.output as { procId: string }).procId;
  };
  return { context, tool, spawn };
}

describe('wait_for_process', () => {
  it('returns the matching line of a server that became ready', async () => {
    const { context, tool, spawn } = setup();
    const id = await spawn('echo booting; sleep 0.2; echo "listening on 5173"; sleep 30');
    const answer = await tool.execute(context, {
      process_id: id,
      until: 'listening on \\d+',
      timeout_ms: 5_000,
    });
    expect(answer).toMatchObject({
      ok: true,
      value: { reason: 'matched', state: 'running', matched: 'listening on 5173' },
    });
  });

  it('returns the exit code of a build when it ends', async () => {
    const { context, tool, spawn } = setup();
    const id = await spawn('echo compiling; sleep 0.2; exit 2');
    const answer = await tool.execute(context, { process_id: id });
    expect(answer).toMatchObject({ ok: true, value: { reason: 'exited', state: 'exited', exitCode: 2 } });
    expect(JSON.stringify(answer)).toContain('compiling');
  });

  it('says timeout while it still runs, after the time asked for', async () => {
    const { context, tool, spawn } = setup();
    const id = await spawn('sleep 30');
    const answer = await tool.execute(context, { process_id: id, timeout_ms: 150 });
    expect(answer).toMatchObject({ ok: true, value: { reason: 'timeout', state: 'running', exitCode: null } });
  });

  it('tells the agent to use it instead of sleep-polling', () => {
    const { tool } = setup();
    expect(tool.description).toMatch(/instead of sleep/);
  });
});
