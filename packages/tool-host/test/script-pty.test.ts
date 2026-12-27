/**
 * The terminal's TTY without node-pty (shakeout item 15: "/bin/sh: can't access tty"): script(1) gives the shell a
 * pseudo-terminal over the same pipes. The proof runs a real shell through each adapter and asks it `tty`; the pipe
 * adapter is the negative control (no TTY).
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeFs } from '../src/node/fs.ts';
import { createPipePtyAdapter, createScriptPtyAdapter, defaultPtyAdapter, findScript } from '../src/node/pty.ts';
import type { PtyAdapter } from '../src/host/types.ts';

const script = findScript();
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function ask(adapter: PtyAdapter, line: string): Promise<string> {
  const env: Record<string, string> = { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: os.tmpdir() };
  const pty = adapter.spawn({ cwd: '.', cols: 100, rows: 30, env, shell: '/bin/sh' });
  let out = '';
  pty.onData((chunk) => {
    out += chunk;
  });
  const done = new Promise<void>((resolve) => {
    pty.onExit(() => {
      resolve();
    });
  });
  pty.write(`${line}; exit\r`);
  const timer = setTimeout(() => {
    pty.kill();
  }, 10_000);
  await done;
  clearTimeout(timer);
  return out;
}

describe.skipIf(script === null)('script(1) terminals', () => {
  async function fs(): Promise<NodeFs> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'script-pty-'));
    dirs.push(dir);
    return NodeFs.create(dir);
  }

  it('gives the shell a TTY of the size asked for', async () => {
    const out = await ask(createScriptPtyAdapter(await fs(), script ?? 'script'), 'tty; stty size');
    expect(out).toMatch(/\/dev\/pts\/\d+/);
    expect(out).toContain('30 100');
    expect(out).not.toContain('not a tty');
  });

  it('is what the default picks on Linux', async () => {
    const out = await ask(defaultPtyAdapter(await fs()), 'tty');
    expect(out).toMatch(/\/dev\/pts\/\d+/);
  });

  it('the pipe shell has none (the negative control)', async () => {
    const out = await ask(createPipePtyAdapter(await fs()), 'tty');
    expect(out).toContain('not a tty');
  });
});
