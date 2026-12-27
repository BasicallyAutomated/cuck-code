/**
 * Stored logs (A3.27): a command's output goes to a file the command itself writes, its exit code beside it, so any
 * process reads the result by id, and nothing of the command is spliced into the runner script.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readStoredLog, spawnStored, storedPaths } from './stored-log.ts';

const dir = mkdtempSync(join(tmpdir(), 'cc-stored-'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function exited(id: string): Promise<Awaited<ReturnType<typeof readStoredLog>>> {
  for (let i = 0; i < 200; i += 1) {
    const read = await readStoredLog(dir, id);
    if (read.state === 'exited') return read;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`${id} never exited`);
}

describe.skipIf(process.platform === 'win32')('stored logs', () => {
  it('keeps stdout and stderr and the exit code, readable by offset', async () => {
    spawnStored({
      command: 'echo one; echo two >&2; exit 3',
      cwd: dir,
      env: { PATH: process.env['PATH'] ?? '' },
      dir,
      id: 'a',
    });
    const read = await exited('a');
    expect(read.exitCode).toBe(3);
    expect(read.text).toBe('one\ntwo\n');
    expect((await readStoredLog(dir, 'a', 4)).text).toBe('two\n');
  });

  it('runs the command as given: quotes and dollars are the command’s, never the runner’s', async () => {
    spawnStored({
      command: `printf '%s' "$HOME-'"'x'"'"`,
      cwd: dir,
      env: { PATH: process.env['PATH'] ?? '', HOME: '/h' },
      dir,
      id: 'quoted',
    });
    expect((await exited('quoted')).text).toBe("/h-'x'");
  });

  it('an exited read is the whole log, read however close to the end it lands', async () => {
    // Readers poll as fast as they can while each command ends: no `exited` answer may carry less than the output.
    const ids = Array.from({ length: 24 }, (_, i) => `race-${String(i)}`);
    for (const [i, id] of ids.entries()) {
      spawnStored({
        command: `sleep 0.0${String(i % 10)}; printf 'done-%s' ${String(i)}`,
        cwd: dir,
        env: { PATH: process.env['PATH'] ?? '' },
        dir,
        id,
      });
    }
    const short: string[] = [];
    await Promise.all(
      ids.map(async (id, i) => {
        for (let n = 0; n < 20_000; n += 1) {
          const read = await readStoredLog(dir, id);
          if (read.state !== 'exited') continue;
          if (read.text !== `done-${String(i)}`) short.push(`${id}: '${read.text}'`);
          return;
        }
        throw new Error(`${id} never exited`);
      }),
    );
    expect(short).toEqual([]);
  });

  it('answers unknown for a log that does not exist, and refuses an id that is a path', async () => {
    expect(await readStoredLog(dir, 'never')).toMatchObject({ state: 'unknown', total: 0 });
    expect(() => storedPaths(dir, '../escape')).toThrow(/letters, digits/);
  });
});
