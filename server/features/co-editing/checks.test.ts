/**
 * Disposing a project's checks (A4g.9) at app close: what is running is stopped and waited for before the snapshot is
 * removed. A command still writing in the snapshot while it was removed made the removal fail (ENOTEMPTY in the
 * loaded T3 server shard at cfa3c857, verify-session-checks' afterAll) and left the folder behind after the close.
 */
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { localRunner, snapshotChecks, type CommandRunner } from './checks.ts';

let root = '';

async function project(): Promise<{ root: string; scratch: string }> {
  root = await mkdtemp(path.join(tmpdir(), 'cc-co-edit-checks-'));
  await writeFile(path.join(root, 'a.ts'), 'export const a = 1;\n');
  return { root, scratch: path.join(root, '.app', 'co-edit') };
}

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const request = { path: 'a.ts', revision: 1, overlay: new Map([['a.ts', 'export const a = 2;\n']]) };

describe('disposing the checks of a project', () => {
  it('stops a command still writing in the snapshot and removes the snapshot after it', async () => {
    const { root: dir, scratch } = await project();
    let started!: () => void;
    const running = new Promise<void>((resolve) => (started = resolve));
    let stoppedBy: 'signal' | 'time' | null = null;
    // A command that, like a test run's cache, writes in the snapshot when it ends.
    const lateWriter: CommandRunner = async (_argv, cwd, _ms, signal) => {
      started();
      stoppedBy = await new Promise<'signal' | 'time'>((resolve) => {
        const timer = setTimeout(() => {
          resolve('time');
        }, 400);
        signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve('signal');
        });
      });
      await mkdir(path.join(cwd, '.cache'), { recursive: true });
      await writeFile(path.join(cwd, '.cache', 'result'), 'late');
      return { status: 'passed', output: '', durationMs: 0 };
    };
    const checks = snapshotChecks({
      root: dir,
      dataFolder: '.app',
      scratchDir: scratch,
      typecheck: ['tc'],
      test: ['t'],
      run: lateWriter,
    });
    const run = checks.run(request).catch(() => null);
    await running;
    await checks.dispose();
    expect(stoppedBy).toBe('signal');
    // Give a writer the old code did not wait for the time to land.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await readdir(scratch)).toEqual([]);
    await run;
    await expect(checks.run(request)).rejects.toThrow(/stopped/);
  });

  it('kills a real command that would run for half a minute', async () => {
    const { root: dir, scratch } = await project();
    const checks = snapshotChecks({
      root: dir,
      dataFolder: '.app',
      scratchDir: scratch,
      // A shell that forks (a second command after it; dash forks even for one): killing only the shell left
      // `sleep` holding the output pipe, so the run ended 30 s later. A real check (`pnpm typecheck`) is such a tree.
      typecheck: ['sh', '-c', 'sleep 30; exit 0'],
      test: ['true'],
      run: localRunner,
    });
    const run = checks.run(request);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const began = Date.now();
    await checks.dispose();
    expect(Date.now() - began).toBeLessThan(10_000);
    const result = await run;
    expect(result.typecheck.status).toBe('error');
    expect(existsSync(scratch) ? await readdir(scratch) : []).toEqual([]);
  });
});
