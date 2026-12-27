/** A2.12: a background process survives the turn, its output is read by offsets, and the kill reaches the tree. */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { rig, type Rig } from './harness.ts';

const live: Rig[] = [];
afterEach(async () => {
  await Promise.all(live.splice(0).map((r) => r.cleanup()));
});

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function until<T>(read: () => Promise<T>, done: (v: T) => boolean, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await read();
    if (done(v) || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
}

const TREE = `
const { spawn } = require('node:child_process');
const child = spawn(process.execPath, ['-e', "require('node:fs').writeFileSync('child.pid', String(process.pid)); setInterval(() => {}, 1000)"], { stdio: 'ignore' });
let n = 0;
setInterval(() => console.log('tick ' + (n += 1)), 150);
`;

describe('A2.12 shell', () => {
  it.skipIf(process.platform === 'win32')(
    'run_command returns the exit code and output of a foreground command',
    async () => {
      const r = await rig();
      live.push(r);
      const s = await r.session();
      expect(await r.run('run_command', { command: 'echo hi; echo err 1>&2; exit 4' }, s)).toMatchObject({
        ok: true,
        // stdout and stderr interleaved, in `stdout` (./../../../../packages/agent-runtime/src/tools/shell/foreground.ts).
        value: { exitCode: 4, stdout: 'hi\nerr\n', stderr: '', termination: 'exit' },
      });
    },
  );

  it('a background process outlives the turn that started it, is read by offsets, and kill reaches the tree', async () => {
    const r = await rig({ files: { 'tree.js': TREE } });
    live.push(r);
    const turn1 = await r.session();
    const started = await r.run('run_command', { command: 'node tree.js', background: true, label: 'tree' }, turn1);
    expect(started.ok).toBe(true);
    const id = (started.ok ? started.value : { processId: '' }) as { processId: string };
    // "A later turn": a different session of the same host reads it with just the id.
    const turn2 = await r.session();
    const first = await until(
      () => r.run('read_process_output', { process_id: id.processId, offset: 0 }, turn2),
      (v) => v.ok && (v.value as { data: string }).data.includes('tick 2'),
    );
    const a = first.ok ? (first.value as { data: string; nextOffset: number; state: string }) : null;
    expect(a?.state).toBe('running');
    const second = await until(
      () => r.run('read_process_output', { process_id: id.processId, offset: a?.nextOffset ?? 0 }, turn2),
      (v) => v.ok && (v.value as { data: string }).data.includes('tick'),
    );
    const b = second.ok ? (second.value as { data: string; offset: number }) : null;
    // Offsets: the second read starts exactly where the first ended, so nothing repeats.
    expect(b?.offset).toBe(a?.nextOffset);
    const firstTicks = (a?.data.match(/tick \d+/g) ?? []).map((t) => Number(t.slice(5)));
    const secondTicks = (b?.data.match(/tick \d+/g) ?? []).map((t) => Number(t.slice(5)));
    expect(Math.min(...secondTicks)).toBe(Math.max(...firstTicks) + 1);
    const pid = Number(
      await until(
        () => readFile(path.join(r.root, 'child.pid'), 'utf8').catch(() => ''),
        (t) => t !== '',
      ),
    );
    expect(alive(pid)).toBe(true);
    expect(await r.run('kill_process', { process_id: id.processId }, turn2)).toMatchObject({
      ok: true,
      value: { state: 'killed' },
    });
    await until(
      () => Promise.resolve(alive(pid)),
      (v) => !v,
      8_000,
    );
    expect(alive(pid)).toBe(false);
  });
});
