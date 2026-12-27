/**
 * A2b.17: long-lived children (`proc.spawn`) get a capped scope of their own, never the caller's group.
 *
 *  - the long-lived enforcer: on a machine that delegates memory (atlas's facts) each child is wrapped in
 *    `systemd-run --user --scope` with MemoryMax and MemorySwapMax=0, unit `cuck-job-svc-…`; where no scope can be
 *    made it says `caller_group` (prlimit only), the weaker answer;
 *  - its cap: the host's lease limits, else CUCK_LONG_LIVED_MEMORY, else half the machine;
 *  - the host routes `proc.spawn` through the backend's long-lived runner and `cmd.run` through the ordinary one;
 *  - mutant, the child placed in the caller's group (`longLived: false`): `proc.spawn` goes through the ordinary
 *    runner, which the routing check catches.
 *
 * No scope is made here (the real one is made in the destructive proof on the disposable target).
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createToolHost } from '../../host/dispatch.ts';
import type { HostProcesses, ProcessExit, ProcessSpec } from '../../host/types.ts';
import { NodeFs } from '../fs.ts';
import { NodeProcesses } from '../process.ts';
import { createLongLivedEnforcer, defaultLongLivedLimits, type EnforcementFacts } from './index.ts';

const GIB = 1024 ** 3;
const ATLAS: EnforcementFacts = {
  platform: 'linux',
  root: false,
  cgroupV2: true,
  delegated: new Set(['memory', 'pids']),
  systemdRun: true,
  prlimit: true,
  nvidiaSmi: false,
};

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('long-lived children', () => {
  it('a scope of their own where memory is delegated: MemoryMax, no swap, a svc unit, a high oom score', async () => {
    const enforcer = await createLongLivedEnforcer({
      facts: ATLAS,
      scopeWorks: true,
      limits: { memoryBytes: 16 * GIB, cores: 4 },
    });
    expect(enforcer.placement).toBe('own_scope');
    const wrapped = enforcer.wrap('7', ['/bin/sh', '-c', 'qemu-system-x86_64 -m 16G']);
    expect(wrapped.unit).toBe('cuck-job-svc-7.scope');
    expect(wrapped.argv.slice(0, 5)).toEqual(['systemd-run', '--user', '--scope', '--quiet', '--collect']);
    expect(wrapped.argv).toContain(`MemoryMax=${String(16 * GIB)}`);
    expect(wrapped.argv).toContain('MemorySwapMax=0');
    expect(wrapped.argv.join(' ')).toContain('echo 1000 > /proc/self/oom_score_adj');
    expect(wrapped.argv.slice(-3)).toEqual(['/bin/sh', '-c', 'qemu-system-x86_64 -m 16G']);
  });

  it('no scope can be made (no user manager, a container): caller_group, prlimit only', async () => {
    const enforcer = await createLongLivedEnforcer({
      facts: ATLAS,
      scopeWorks: false,
      limits: { memoryBytes: GIB, cores: 1 },
    });
    expect(enforcer.placement).toBe('caller_group');
    expect(enforcer.wrap('1', ['x']).argv[0]).toBe('prlimit');
    const mac = await createLongLivedEnforcer({
      facts: { ...ATLAS, platform: 'darwin', prlimit: false },
      scopeWorks: false,
    });
    expect(mac.placement).toBe('caller_group');
    expect(mac.wrap('1', ['x']).argv).toEqual(['x']);
  });

  it('the cap: the lease’s limits, else CUCK_LONG_LIVED_MEMORY, else half the machine', async () => {
    expect(defaultLongLivedLimits({ CUCK_LONG_LIVED_MEMORY: '16G' }, 64 * GIB).memoryBytes).toBe(16 * GIB);
    expect(defaultLongLivedLimits({}, 64 * GIB).memoryBytes).toBe(32 * GIB);
    expect(defaultLongLivedLimits({ CUCK_LONG_LIVED_MEMORY: 'soon' }, 8 * GIB).memoryBytes).toBe(4 * GIB);
    const leased = await createLongLivedEnforcer({
      facts: ATLAS,
      scopeWorks: true,
      limits: { memoryBytes: 3 * GIB, cores: 2 },
    });
    expect(leased.limits?.memoryBytes).toBe(3 * GIB);
  });

  it('NodeProcesses has a long-lived runner unless told not to (the caller-group mutant)', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'cc50-ll-'));
    dirs.push(dir);
    const fs = await NodeFs.create(dir);
    expect(new NodeProcesses(fs).longLived).toBeDefined();
    expect(new NodeProcesses(fs, null, { longLived: false }).longLived).toBeUndefined();
  });

  for (const placed of ['own scope', 'mutant: in the caller’s group'] as const) {
    it(`the host sends proc.spawn to the long-lived runner and cmd.run to the ordinary one (${placed})`, async () => {
      const dir = await mkdtemp(path.join(os.tmpdir(), 'cc50-route-'));
      dirs.push(dir);
      const fs = await NodeFs.create(dir);
      const seen: string[] = [];
      const runner = (name: string): HostProcesses => ({
        quote: (argument) => `'${argument}'`,
        run(spec: ProcessSpec): Promise<ProcessExit> {
          seen.push(`${name}:${spec.command}`);
          return Promise.resolve({ exitCode: 0, signal: null });
        },
      });
      const processes: HostProcesses =
        placed === 'own scope' ? { ...runner('ordinary'), longLived: runner('own-scope') } : runner('ordinary');
      const host = createToolHost({
        name: 'test',
        version: '1',
        platform: 'linux',
        backend: { fs, processes },
        paths: { rootAbsolute: fs.root, windows: false },
        env: { host: { PATH: process.env['PATH'] ?? '' } },
        permissions: { mode: 'bypass', allowBypass: true },
      });
      await host.call({ id: '1', tool: 'proc.spawn', input: { command: 'dev-server' } });
      await host.call({ id: '2', tool: 'cmd.run', input: { command: 'echo hi' } });
      await new Promise((resolve) => setTimeout(resolve, 20));
      const spawned = seen.find((entry) => entry.endsWith(':dev-server'));
      if (placed === 'own scope') expect(spawned).toBe('own-scope:dev-server');
      // The mutant: the long-lived child ran through the ordinary runner, in the caller's group.
      else expect(spawned).toBe('ordinary:dev-server');
      expect(seen).toContain('ordinary:echo hi');
    });
  }
});
