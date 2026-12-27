/**
 * A command whose shell exits while a background job it started still holds its output (issue 2026-12-19: the
 * longrun chat's `nohup vite preview > log 2>&1 & sleep 2; node -e fetch(…)` hung for half an hour past its 30 s
 * timeout): the timeout, and a cancel, still end it. Before, `kill` returned early because the shell itself had
 * exited, so the process group holding the pipes was never signalled and the run waited for `close` forever.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NodeFs } from './fs.ts';
import { NodeProcesses } from './process.ts';

const posix = process.platform !== 'win32';

describe.runIf(posix)('a command whose background job holds its output', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'cc-proc-holder-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('ends when its signal aborts, after the shell has already exited', async () => {
    const processes = new NodeProcesses(await NodeFs.create(dir), null, { longLived: false });
    const controller = new AbortController();
    let output = '';
    const started = Date.now();
    const run = processes.run({
      command: '( sleep 30 ) & echo ready',
      cwd: '.',
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
      signal: controller.signal,
      onOutput: (_stream, chunk) => {
        output += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString();
        // The shell has printed its last line and exits; the subshell's sleep still holds stdout.
        if (output.includes('ready'))
          setTimeout(() => {
            controller.abort();
          }, 300);
      },
    });
    const exit = await Promise.race([
      run,
      new Promise<'hung'>((resolve) =>
        setTimeout(() => {
          resolve('hung');
        }, 6_000),
      ),
    ]);
    expect(exit).not.toBe('hung');
    expect(Date.now() - started).toBeLessThan(6_000);
  }, 10_000);
});
