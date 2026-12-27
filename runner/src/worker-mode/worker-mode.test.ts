import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../config.ts';
import { resolveRoot } from '../paths.ts';
import { LABELS } from '../template.ts';
import { HostExecEngine } from './host-engine.ts';
import { projectFor, SERVER_OWNER, WorkerRunner } from './index.ts';

const OWNER = '6f1d3a52-6a0c-4f2e-9a43-0c8b3f5e2a11';
const PROJECT = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const UID = process.getuid?.() ?? 1000;

let base: string;
let root: string;
let engine: HostExecEngine;
let runner: WorkerRunner;

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'cc-worker-runner-'));
  await mkdir(path.join(base, 'org', OWNER, PROJECT), { recursive: true });
  await mkdir(path.join(base, 'server', PROJECT), { recursive: true });
  root = await resolveRoot(base);
  engine = new HostExecEngine();
  runner = new WorkerRunner({
    config: parseConfig({
      runnerId: 'worker-1',
      hubUrl: 'ws://127.0.0.1:1/unused',
      socketPath: '/nonexistent.sock',
      projectRoot: base,
      sandboxUid: UID,
      sandboxGid: UID,
      images: { base: `alpine@sha256:${'2'.repeat(64)}` },
      profiles: { small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 } },
      idleStopSeconds: 60,
    }),
    engine,
    realRoot: root,
  });
});
afterEach(async () => {
  runner.close();
  await rm(base, { recursive: true, force: true });
});

describe('the runner on a worker (A3.6)', () => {
  it('maps a project folder to the runner’s layout, and refuses any other folder', () => {
    expect(projectFor(root, path.join(root, 'org', OWNER, PROJECT))).toEqual({
      scope: 'org',
      ownerId: OWNER,
      projectId: PROJECT,
    });
    expect(projectFor(root, path.join(root, 'server', PROJECT))).toEqual({
      scope: 'server',
      ownerId: SERVER_OWNER,
      projectId: PROJECT,
    });
    for (const folder of [
      root,
      path.dirname(root),
      path.join(root, 'org', OWNER),
      path.join(root, 'org', OWNER, PROJECT, 'src'),
      path.join(root, 'elsewhere', PROJECT),
      path.join(root, 'server', 'not-a-uuid'),
    ])
      expect(() => projectFor(root, folder), folder).toThrow('not a project folder');
  });

  it('makes the folder’s sandbox from the template, labelled with the lease, and runs in it', async () => {
    const folder = path.join(root, 'org', OWNER, PROJECT);
    const sandboxId = await runner.ensure(folder, 'lease-1');
    const container = engine.containers.get(sandboxId);
    expect(container?.body?.HostConfig.Mounts[0]?.Source).toBe(folder);
    expect(container?.body?.HostConfig.NetworkMode).toBe('none');
    expect(container?.labels[LABELS.lease]).toBe('lease-1');
    const result = await runner.exec(sandboxId, ['/bin/sh', '-c', 'pwd'], '/work', 30);
    expect(result).toMatchObject({ exitCode: 0, timedOut: false });
    expect(result.stdout.trim()).toBe(folder);
    // The same folder reuses its sandbox.
    expect(await runner.ensure(folder, 'lease-2')).toBe(sandboxId);
  });

  it('refuses a folder replaced by a symlink, as the runner always does', async () => {
    const other = path.join(root, 'server', '2b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d');
    await symlink(path.join(root, 'server', PROJECT), other);
    await expect(runner.ensure(other, 'lease-3')).rejects.toThrow('symlink');
  });
});
