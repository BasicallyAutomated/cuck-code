/**
 * `proc.wait` (backlog blind-poll-sleeps, no-event-completion): one call blocks until a background process exits,
 * prints a line that matches, or its own timeout, so an agent never sleep-polls `proc.read`. It is woken by the
 * process's output and exit, and it is timed by itself: the host's 30 s timer for other tools never cuts it short.
 */
import { describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../memory/index.ts';
import type { ProcWaitOutput, ToolInput, ToolName, ToolResult } from '../protocol/tools.ts';

const BYPASS = { permissions: { mode: 'bypass', allowBypass: true } } as const;
let ids = 0;
async function call<T extends ToolName>(
  host: ReturnType<typeof createMemoryToolHost>,
  tool: T,
  input: ToolInput<T>,
): Promise<ToolResult<T>> {
  ids += 1;
  return await host.call({ id: `c${String(ids)}`, tool, input });
}

async function spawn(host: ReturnType<typeof createMemoryToolHost>, command: string): Promise<string> {
  const spawned = await call(host, 'proc.spawn', { command });
  if (!spawned.ok) throw new Error(spawned.error.message);
  return spawned.output.procId;
}

async function wait(
  host: ReturnType<typeof createMemoryToolHost>,
  input: ToolInput<'proc.wait'>,
): Promise<ProcWaitOutput> {
  const waited = await call(host, 'proc.wait', input);
  if (!waited.ok) throw new Error(`${waited.error.code}: ${waited.error.message}`);
  return waited.output;
}

describe('proc.wait', () => {
  it('is announced with the other process tools', () => {
    expect(createMemoryToolHost(BYPASS).hello().tools).toContain('proc.wait');
  });

  it('returns when a line matches, with the line and the offset just past it', async () => {
    const host = createMemoryToolHost(BYPASS);
    const procId = await spawn(host, 'echo starting; sleep 0.2; echo "ready on 5173"; sleep 5');
    const ready = await wait(host, { procId, until: 'ready on \\d+', timeoutMs: 5_000 });
    expect(ready.reason).toBe('matched');
    expect(ready.matched).toBe('ready on 5173');
    expect(ready.state).toBe('running');
    expect(ready.waitedMs).toBeGreaterThanOrEqual(100);
    expect(ready.tail).toContain('starting');
    // A line printed before the wait counts (offset 0, the default) ...
    const again = await wait(host, { procId, until: 'ready', timeoutMs: 5_000 });
    expect(again.reason).toBe('matched');
    expect(again.waitedMs).toBeLessThan(100);
    // ... and from `nextOffset` on it does not.
    const after = await wait(host, { procId, until: 'ready', offset: ready.nextOffset, timeoutMs: 150 });
    expect(after.reason).toBe('timeout');
    await call(host, 'proc.kill', { procId, tree: true });
  });

  it('returns when the process exits, with its exit code and the tail of its output', async () => {
    const host = createMemoryToolHost(BYPASS);
    const procId = await spawn(host, 'echo built; sleep 0.2; exit 3');
    const ended = await wait(host, { procId, timeoutMs: 5_000 });
    expect(ended).toMatchObject({ reason: 'exited', state: 'exited', exitCode: 3, matched: null });
    expect(ended.tail).toContain('built');
  });

  it('a pattern that never shows returns at the exit, not at the timeout', async () => {
    const host = createMemoryToolHost(BYPASS);
    const procId = await spawn(host, 'echo nope; sleep 0.1; exit 0');
    const ended = await wait(host, { procId, until: 'ready', timeoutMs: 5_000 });
    expect(ended.reason).toBe('exited');
    expect(ended.waitedMs).toBeLessThan(2_000);
  });

  it('a killed process wakes the wait', async () => {
    const host = createMemoryToolHost(BYPASS);
    const procId = await spawn(host, 'sleep 30');
    const waiting = wait(host, { procId, timeoutMs: 5_000 });
    await call(host, 'proc.kill', { procId, tree: true });
    expect(await waiting).toMatchObject({ reason: 'exited', state: 'killed' });
  });

  it('runs to its own timeout even past the host timer for other tools', async () => {
    const host = createMemoryToolHost({ ...BYPASS, limits: { defaultToolTimeoutMs: 50 } });
    const procId = await spawn(host, 'sleep 30');
    const waited = await wait(host, { procId, timeoutMs: 300 });
    expect(waited).toMatchObject({ reason: 'timeout', state: 'running' });
    expect(waited.waitedMs).toBeGreaterThanOrEqual(250);
    await call(host, 'proc.kill', { procId, tree: true });
  });

  it('refuses a bad pattern, an unknown process and a timeout past the cap', async () => {
    const host = createMemoryToolHost(BYPASS);
    const procId = await spawn(host, 'sleep 30');
    const bad = await call(host, 'proc.wait', { procId, until: '(' });
    expect(bad.ok ? null : bad.error.code).toBe('invalid_input');
    const unknown = await call(host, 'proc.wait', { procId: 'proc-nope' });
    expect(unknown.ok ? null : unknown.error.code).toBe('not_found');
    const long = await call(host, 'proc.wait', { procId, timeoutMs: 3_600_000 });
    expect(long.ok ? null : long.error.code).toBe('invalid_input');
    await call(host, 'proc.kill', { procId, tree: true });
  });
});
