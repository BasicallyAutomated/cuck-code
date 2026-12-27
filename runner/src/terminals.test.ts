import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectCapabilities } from './capabilities.ts';
import { parseConfig } from './config.ts';
import { FakeEngine } from './fake-engine.ts';
import { resolveRoot } from './paths.ts';
import { Runner } from './runner.ts';
import type { RunnerStream } from './terminals.ts';

const OWNER = '6f1d3a52-6a0c-4f2e-9a43-0c8b3f5e2a11';
const PROJECT = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const LEASE = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';
const UID = process.getuid?.() ?? 1000;

let base: string;
let engine: FakeEngine;
let frames: RunnerStream[];
let clock: number;
let runner: Runner;

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'cc-runner-tty-'));
  await mkdir(path.join(base, 'org', OWNER, PROJECT), { recursive: true });
  engine = new FakeEngine();
  frames = [];
  clock = 1_000_000;
  runner = new Runner(
    parseConfig({
      runnerId: 'test-1',
      hubUrl: 'ws://127.0.0.1:1/v1/runner/link',
      socketPath: '/nonexistent.sock',
      projectRoot: base,
      sandboxUid: UID,
      sandboxGid: UID,
      images: { base: `alpine@sha256:${'2'.repeat(64)}` },
      profiles: { small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 } },
      idleStopSeconds: 60,
    }),
    {
      engine,
      capabilities: detectCapabilities({ CPUCfsQuota: true }, {}),
      realRoot: await resolveRoot(base),
      emit: () => undefined,
      emitStream: (frame) => frames.push(frame),
      now: () => clock,
    },
  );
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('terminals in a sandbox', () => {
  it('opens a shell the runner chooses, as the sandbox user, and streams it back', async () => {
    const sandbox = await runner.ensureSandbox({ scope: 'org', ownerId: OWNER, projectId: PROJECT }, 'small', LEASE);
    const opened = (await runner.handle({
      op: 'ptyOpen',
      sandboxId: sandbox.sandboxId,
      cwd: '/work',
      cols: 80,
      rows: 24,
    })) as { ptyId: string; shell: string };
    const tty = [...engine.ttys.values()][0];
    expect(tty?.spec.user).toBe(`${String(UID)}:${String(UID)}`);
    expect(tty?.spec.argv.slice(0, 3)).toEqual(['/bin/sh', '-c', 'printf %s "$$" > "$1"; exec "$2" -i']);
    expect(tty?.spec.env).toEqual(['TERM=xterm-256color', 'LANG=C.UTF-8', 'HOME=/tmp']);
    await runner.handle({ op: 'ptyInput', ptyId: opened.ptyId, data: 'echo hi\r' });
    await runner.handle({ op: 'ptyResize', ptyId: opened.ptyId, cols: 100, rows: 30 });
    expect(tty?.cols).toBe(100);
    expect(frames).toEqual([{ kind: 'pty.data', ptyId: opened.ptyId, data: 'echo hi\r' }]);
    await runner.handle({ op: 'ptyInput', ptyId: opened.ptyId, data: 'exit\r' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(frames.at(-1)).toEqual({ kind: 'pty.exit', ptyId: opened.ptyId, exitCode: 0 });
    expect(runner.terminals.size).toBe(0);
  });

  it('keeps the sandbox from the idle stop while the terminal is used', async () => {
    const sandbox = await runner.ensureSandbox({ scope: 'org', ownerId: OWNER, projectId: PROJECT }, 'small', LEASE);
    const opened = (await runner.handle({
      op: 'ptyOpen',
      sandboxId: sandbox.sandboxId,
      cwd: '/work',
      cols: 80,
      rows: 24,
    })) as { ptyId: string };
    clock += 50_000;
    await runner.handle({ op: 'ptyInput', ptyId: opened.ptyId, data: 'x' });
    clock += 50_000;
    await runner.tick();
    expect(engine.containers.get(sandbox.sandboxId)?.state).toBe('running');
    clock += 61_000;
    await runner.tick();
    expect(engine.containers.get(sandbox.sandboxId)?.state).toBe('exited');
  });

  it('acts only on its own sandboxes and its own terminals', async () => {
    const stranger = engine.add('cc-postgres', { 'cc.runner': 'test-1' });
    await expect(
      runner.handle({ op: 'ptyOpen', sandboxId: stranger.id, cwd: '/work', cols: 80, rows: 24 }),
    ).rejects.toThrow('No such sandbox');
    await expect(
      runner.handle({ op: 'ptyInput', ptyId: '7c1d3a52-6a0c-4f2e-9a43-0c8b3f5e2a11', data: 'x' }),
    ).rejects.toThrow('No such terminal');
    expect(engine.ttys.size).toBe(0);
  });

  it('closes a terminal: hangs it up and answers', async () => {
    const sandbox = await runner.ensureSandbox({ scope: 'org', ownerId: OWNER, projectId: PROJECT }, 'small', LEASE);
    const opened = (await runner.handle({
      op: 'ptyOpen',
      sandboxId: sandbox.sandboxId,
      cwd: '/work',
      cols: 80,
      rows: 24,
    })) as { ptyId: string };
    const closed = await runner.handle({ op: 'ptyClose', ptyId: opened.ptyId });
    expect(closed).toEqual({ exitCode: null });
    expect(frames.at(-1)).toEqual({ kind: 'pty.exit', ptyId: opened.ptyId, exitCode: null });
    await expect(runner.handle({ op: 'ptyClose', ptyId: opened.ptyId })).rejects.toThrow('No such terminal');
  });
});
