import { describe, expect, it } from 'vitest';
import type { InstallResult } from '../../../runner/src/warm/warm.ts';
import { projectInstallAccess, toolboxImages } from './installs.ts';

const status: InstallResult['status'] = {
  projectId: 'p',
  key: 'abcdef0123456789',
  state: 'ready',
  imageId: 'sha256:x',
  lastBuild: { ms: 10, steps: 1, at: '2026-11-16T00:00:00.000Z' },
  lastStart: null,
  reason: null,
  setup: [{ manager: 'pip', packages: ['six'] }],
  devcontainer: null,
  manifests: [],
  refused: [],
};

function access(network: 'off' | 'registries', result: Partial<InstallResult> = {}) {
  const calls: unknown[] = [];
  const target = {
    runnerId: 'r1',
    sandboxId: () => Promise.resolve('s1'),
    network: () => Promise.resolve(network),
  };
  const sandboxes = {
    install(runnerId: string, sandboxId: string, step: unknown): Promise<InstallResult> {
      calls.push({ runnerId, sandboxId, step });
      return Promise.resolve({ landed: 'sandbox', exitCode: 0, output: '', remembered: true, status, ...result });
    },
  };
  return { calls, install: projectInstallAccess(sandboxes, target) };
}

const request = { sessionId: 's', manager: 'pip' as const, packages: ['six'], baseImage: null };

describe('the project install access (A2.8)', () => {
  it('refuses with what to turn on when the network is off, and never reaches the runner', async () => {
    const { calls, install } = access('off');
    const answer = await install.install(request, new AbortController().signal);
    expect(answer.status).toBe('refused');
    expect(answer.status === 'refused' ? answer.reason : '').toMatch(/Package registries/);
    expect(calls).toEqual([]);
  });
  it('installs through the runner and says it was remembered into the warm image', async () => {
    const { calls, install } = access('registries');
    const answer = await install.install(request, new AbortController().signal);
    expect(calls).toEqual([{ runnerId: 'r1', sandboxId: 's1', step: { manager: 'pip', packages: ['six'] } }]);
    expect(answer).toMatchObject({ status: 'installed', packages: ['six'] });
    expect(answer.status === 'installed' ? answer.rememberedAs : null).toMatch(/warm image abcdef012345/);
  });
  it('a failed install is refused with its output', async () => {
    const { install } = access('registries', { exitCode: 1, output: 'No matching distribution', remembered: false });
    const answer = await install.install(request, new AbortController().signal);
    expect(answer.status === 'refused' ? answer.reason : '').toMatch(/No matching distribution/);
  });
  it('lists the toolbox catalogue, every image pinned by digest', () => {
    for (const image of toolboxImages()) expect(image.ref).toMatch(/@sha256:[0-9a-f]{64}$/);
  });
});
