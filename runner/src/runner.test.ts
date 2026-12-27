import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectCapabilities } from './capabilities.ts';
import { parseConfig, type RunnerConfig } from './config.ts';
import { FakeEngine } from './fake-engine.ts';
import { resolveRoot } from './paths.ts';
import { Runner, type RunnerEvent } from './runner.ts';
import { LABELS } from './template.ts';
import type { ProjectRef } from './vocabulary.ts';

const OWNER = '6f1d3a52-6a0c-4f2e-9a43-0c8b3f5e2a11';
const PROJECT = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const LEASE = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';
const REF: ProjectRef = { scope: 'org', ownerId: OWNER, projectId: PROJECT };
const UID = process.getuid?.() ?? 1000;

let base: string;
let engine: FakeEngine;
let events: RunnerEvent[];
let clock: number;
let runner: Runner;

function config(root: string): RunnerConfig {
  return parseConfig({
    runnerId: 'test-1',
    hubUrl: 'ws://127.0.0.1:1/v1/runner/link',
    socketPath: '/nonexistent.sock',
    projectRoot: root,
    sandboxUid: UID,
    sandboxGid: UID,
    images: { base: `alpine@sha256:${'2'.repeat(64)}` },
    profiles: { small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 } },
    idleStopSeconds: 60,
  });
}

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'cc-runner-'));
  await mkdir(path.join(base, 'org', OWNER, PROJECT), { recursive: true });
  engine = new FakeEngine();
  events = [];
  clock = 1_000_000;
  runner = new Runner(config(base), {
    engine,
    capabilities: detectCapabilities({ CPUCfsQuota: true }, {}),
    realRoot: await resolveRoot(base),
    emit: (event) => events.push(event),
    now: () => clock,
  });
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('the runner', () => {
  it('creates one sandbox per project from the template, then reuses and restarts it', async () => {
    const first = await runner.ensureSandbox(REF, 'small', LEASE);
    const created = engine.containers.get(first.sandboxId);
    expect(created?.body?.HostConfig.Mounts[0]?.Source).toBe(path.join(await resolveRoot(base), 'org', OWNER, PROJECT));
    expect(created?.labels[LABELS.runner]).toBe('test-1');
    await runner.stop(first.sandboxId);
    const again = await runner.ensureSandbox(REF, 'small', LEASE);
    expect(again.sandboxId).toBe(first.sandboxId);
    expect(engine.containers.get(first.sandboxId)?.state).toBe('running');
    expect(engine.calls.filter((call) => call.startsWith('create'))).toHaveLength(1);
  });

  it('refuses a same-named container it did not make', async () => {
    engine.add(runner.sandboxName(PROJECT), {});
    await expect(runner.ensureSandbox(REF, 'small', LEASE)).rejects.toThrow('not this runner');
  });

  it('acts on nobody else’s containers: unlabelled, or another runner’s', async () => {
    const foreign = engine.add('cc-postgres', {});
    const other = engine.add('cc-sbx-test-2-x', { [LABELS.runner]: 'test-2' });
    const spoofed = engine.add('cc-postgres-2', { [LABELS.runner]: 'test-1' });
    for (const target of [foreign, other, spoofed]) {
      await expect(runner.stop(target.id)).rejects.toThrow('No such sandbox');
      await expect(runner.remove(target.id)).rejects.toThrow('No such sandbox');
      await expect(runner.exec(target.id, ['id'], '/work', null)).rejects.toThrow('No such sandbox');
      expect(engine.containers.get(target.id)?.state).toBe('running');
    }
    expect(await runner.list()).toEqual([]);
  });

  it('stops a sandbox idle for its limit, never one with a command in flight', async () => {
    const sandbox = await runner.ensureSandbox(REF, 'small', LEASE);
    let release: () => void = () => undefined;
    engine.execHandler = () =>
      new Promise((resolve) => {
        release = () => {
          resolve({ exitCode: 0, stdout: '', stderr: '', truncated: false });
        };
      });
    const running = runner.exec(sandbox.sandboxId, ['sleep', '999'], '/work', null);
    clock += 61_000;
    await runner.tick();
    expect(engine.containers.get(sandbox.sandboxId)?.state).toBe('running');
    release();
    await running;
    clock += 59_000;
    await runner.tick();
    expect(engine.containers.get(sandbox.sandboxId)?.state).toBe('running');
    clock += 2_000;
    await runner.tick();
    expect(engine.containers.get(sandbox.sandboxId)?.state).toBe('exited');
    expect(events).toEqual([expect.objectContaining({ kind: 'idle-stopped', reason: 'Stopped: idle for 1 min.' })]);
    // Its stop is the runner's own: the next tick does not report it again.
    await runner.tick();
    expect(events).toHaveLength(1);
  });

  it('stops a sandbox whose command runs past its limit, and says so', async () => {
    const sandbox = await runner.ensureSandbox(REF, 'small', LEASE);
    engine.execHandler = (signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      });
    const result = await runner.exec(sandbox.sandboxId, ['sleep', '999'], '/work', 1);
    expect(result.timedOut).toBe(true);
    expect(engine.containers.get(sandbox.sandboxId)?.state).toBe('exited');
    expect(events).toEqual([
      expect.objectContaining({ kind: 'exec-timeout', reason: 'Stopped: a command ran past its 1 s limit.' }),
    ]);
  });

  it('reports a kernel OOM kill once, with its cap', async () => {
    const sandbox = await runner.ensureSandbox(REF, 'small', LEASE);
    const container = engine.containers.get(sandbox.sandboxId);
    if (container === undefined) throw new Error('no container');
    container.state = 'exited';
    container.oomKilled = true;
    container.finishedAt = '2026-11-12T10:00:00Z';
    await runner.tick();
    await runner.tick();
    expect(events).toEqual([
      expect.objectContaining({
        kind: 'oom-killed',
        projectId: PROJECT,
        reason: 'Killed: it reached its 256 MiB memory cap.',
      }),
    ]);
  });
});
