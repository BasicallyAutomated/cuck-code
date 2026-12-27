/**
 * Incident 2026-12-01: a self-update restart took 3 minutes because `cuck serve` stopped its engine cleanly (turns
 * drained in 13 ms) and then lived on, held by a handle the engine left open, until Docker's 180 s stop grace killed
 * it. After `serve` returns the process now exits by itself within SERVE_EXIT_GRACE_MS and names what held it.
 *
 *  - a real node process holding a ref'd handle exits within the grace once armed, and says what held it;
 *  - negative control: the same process without the exit armed is still running well after the grace;
 *  - a process that ends by itself is not held by the armed timer (it is unref'd).
 */
import { spawn } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { describeResources, exitOnceServeStopped } from '../src/engine/stopped-exit.ts';

const MODULE = new URL('../src/engine/stopped-exit.ts', import.meta.url).pathname;

/** Runs a node script; resolves with its exit code (null: still running at `waitMs`, then killed) and stderr. */
function runScript(source: string, waitMs: number): Promise<{ code: number | null; stderr: string; ms: number }> {
  const started = Date.now();
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ code: null, stderr, ms: Date.now() - started });
    }, waitMs);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stderr, ms: Date.now() - started });
    });
  });
}

/** A stand-in for an engine that stopped but left a child process and an interval open. */
const held = (armed: boolean): string => `
  import { spawn } from 'node:child_process';
  const { exitOnceServeStopped } = await import(${JSON.stringify(MODULE)});
  spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  setInterval(() => {}, 1000);
  process.exitCode = 0;
  ${armed ? 'exitOnceServeStopped(0, { graceMs: 300 });' : ''}
`;

describe('serve exits once its engine stopped', () => {
  it('a process held open by a leftover handle exits within the grace and names what held it', async () => {
    const run = await runScript(held(true), 10_000);
    expect(run.code).toBe(0);
    expect(run.ms).toBeLessThan(8_000);
    expect(run.stderr).toMatch(/still held open \(.*(ChildProcess|ProcessWrap).*Timeout.*\): exiting/);
  });

  it('negative control: without it the same process is still running long after the grace', async () => {
    const run = await runScript(held(false), 2_500);
    expect(run.code).toBeNull();
  });

  it('a process that ends by itself is not held by the armed exit', async () => {
    const run = await runScript(
      `const { exitOnceServeStopped } = await import(${JSON.stringify(MODULE)}); exitOnceServeStopped(0, { graceMs: 60_000 });`,
      10_000,
    );
    expect(run.code).toBe(0);
    expect(run.stderr).toBe('');
  });

  it('counts the open handles in a stable order', () => {
    expect(describeResources(['Timeout', 'TCPSocketWrap', 'Timeout', 'ProcessWrap'])).toBe(
      'ProcessWrap, TCPSocketWrap, Timeout ×2',
    );
    const exit = vi.fn();
    const writes: string[] = [];
    let fire: () => void = () => undefined;
    exitOnceServeStopped(3, {
      exit,
      stderr: { write: (text: string) => writes.push(text) },
      resources: () => [],
      setTimer: (run) => {
        fire = run;
        return {};
      },
    });
    expect(exit).not.toHaveBeenCalled();
    fire();
    expect(exit).toHaveBeenCalledWith(3);
    expect(writes[0]).toContain('nothing named');
  });
});
