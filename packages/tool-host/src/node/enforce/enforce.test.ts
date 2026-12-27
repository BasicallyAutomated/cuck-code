/**
 * A3.9, enforcement on the Node host: what each machine we know amounts to (atlas: memory and pids hard, cpu not
 * capped; a fully delegated box: all hard; prlimit only: weak; Windows/macOS: none), the probe reading a cgroup tree
 * and PATH it is pointed at, and the argv each level wraps a job in. No job is started here: the kill proofs run on
 * the disposable target (scripts/verify/enforce-target.ts), never on atlas.
 */
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  enforcementFrom,
  freezeArgv,
  parseControllers,
  probeFacts,
  scopeUnit,
  wrapJob,
  type EnforcementFacts,
} from './index.ts';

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

describe('the enforcement report', () => {
  it('atlas: memory and pids hard (delegated), cpu not capped, no GPU', () => {
    expect(enforcementFrom(ATLAS)).toEqual({ memory: 'hard', cpu: 'none', pids: 'hard', gpu: 'none' });
  });

  it('every controller delegated, a GPU: all hard, GPU admission only', () => {
    const full = { ...ATLAS, delegated: new Set(['memory', 'cpu', 'pids'] as const), nvidiaSmi: true };
    expect(enforcementFrom(full)).toEqual({ memory: 'hard', cpu: 'hard', pids: 'hard', gpu: 'weak' });
  });

  it('no systemd-run or no cgroup v2: prlimit makes memory weak; cpu and pids none (RLIMIT_NPROC is per user)', () => {
    expect(enforcementFrom({ ...ATLAS, systemdRun: false })).toEqual({
      memory: 'weak',
      cpu: 'none',
      pids: 'none',
      gpu: 'none',
    });
    expect(enforcementFrom({ ...ATLAS, cgroupV2: false, prlimit: false })).toEqual({
      memory: 'none',
      cpu: 'none',
      pids: 'none',
      gpu: 'none',
    });
  });

  it('Windows and macOS on the Node host: none (the Job Object is the Rust host’s)', () => {
    for (const platform of ['win32', 'darwin'] as const) {
      expect(enforcementFrom({ ...ATLAS, platform, nvidiaSmi: true })).toEqual({
        memory: 'none',
        cpu: 'none',
        pids: 'none',
        gpu: 'weak',
      });
    }
  });

  it('reads the controllers a cgroup.controllers file lists', () => {
    expect([...parseControllers('cpuset cpu io memory hugetlb pids rdma misc\n')].sort()).toEqual([
      'cpu',
      'memory',
      'pids',
    ]);
    expect([...parseControllers('memory pids')].sort()).toEqual(['memory', 'pids']);
  });
});

describe('the probe', () => {
  let dir = '';
  afterEach(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true });
  });

  it.skipIf(process.platform !== 'linux')('reads the user manager’s delegation and the tools on PATH', async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'cc-enforce-'));
    const cgroup = path.join(dir, 'cgroup');
    const manager = path.join(cgroup, 'user.slice', 'user-1234.slice', 'user@1234.service');
    await mkdir(manager, { recursive: true });
    await writeFile(path.join(cgroup, 'cgroup.controllers'), 'cpuset cpu io memory pids\n');
    await writeFile(path.join(manager, 'cgroup.controllers'), 'memory pids\n');
    const bin = path.join(dir, 'bin');
    await mkdir(bin);
    for (const tool of ['systemd-run', 'prlimit']) {
      await writeFile(path.join(bin, tool), '#!/bin/sh\n');
      await chmod(path.join(bin, tool), 0o755);
    }
    const runtime = path.join(dir, 'run');
    await mkdir(runtime);
    await writeFile(path.join(runtime, 'bus'), '');
    const facts = await probeFacts({ cgroupRoot: cgroup, uid: 1234, env: { PATH: bin, XDG_RUNTIME_DIR: runtime } });
    expect(facts).toMatchObject({ platform: 'linux', root: false, cgroupV2: true, systemdRun: true, prlimit: true });
    expect([...facts.delegated].sort()).toEqual(['memory', 'pids']);
    expect(facts.nvidiaSmi).toBe(false);
    expect(enforcementFrom(facts)).toEqual({ memory: 'hard', cpu: 'none', pids: 'hard', gpu: 'none' });
    // The user manager delegates, but this process cannot reach its bus (a job runner's own cgroup, no login
    // session: lyra's jobs, "Failed to connect to bus"): no scope, so memory falls back to prlimit, never `hard`.
    for (const env of [{ PATH: bin }, { PATH: bin, XDG_RUNTIME_DIR: path.join(dir, 'absent') }]) {
      const unreachable = await probeFacts({ cgroupRoot: cgroup, uid: 1234, env });
      expect(unreachable.systemdRun).toBe(false);
      expect(enforcementFrom(unreachable)).toEqual({ memory: 'weak', cpu: 'none', pids: 'none', gpu: 'none' });
    }
    // A session bus address is enough (sd-bus dials it), and root uses the system manager, no user bus needed.
    const bus = { PATH: bin, DBUS_SESSION_BUS_ADDRESS: 'unix:path=/x' };
    const dialed = await probeFacts({ cgroupRoot: cgroup, uid: 1234, env: bus });
    expect(dialed.systemdRun).toBe(true);
    expect((await probeFacts({ cgroupRoot: cgroup, uid: 0, env: { PATH: bin } })).systemdRun).toBe(true);
    // Negative control: nothing readable and nothing on PATH is the weakest answer, never an error.
    const nothing = await probeFacts({ cgroupRoot: path.join(dir, 'absent'), uid: 1234, env: { PATH: '' } });
    expect(enforcementFrom(nothing)).toEqual({ memory: 'none', cpu: 'none', pids: 'none', gpu: 'none' });
  });
});

describe('a job wrapped in its limits', () => {
  const argv = ['/bin/sh', '-c', 'pnpm test'];
  const limits = { memoryBytes: 2 * GIB, cores: 1.5, pids: 512 };

  it('hard: its own transient scope, no swap, a high oom score, cpu left out where not delegated', () => {
    const job = wrapJob('j/1', argv, limits, ATLAS, enforcementFrom(ATLAS));
    expect(job.unit).toBe('cuck-job-j-1.scope');
    expect(job.argv.slice(0, 6)).toEqual([
      'systemd-run',
      '--user',
      '--scope',
      '--quiet',
      '--collect',
      '--unit=cuck-job-j-1.scope',
    ]);
    expect(job.argv).toContain(`MemoryMax=${String(2 * GIB)}`);
    expect(job.argv).toContain('MemorySwapMax=0');
    expect(job.argv).toContain('TasksMax=512');
    expect(job.argv.some((arg) => arg.startsWith('CPUQuota='))).toBe(false);
    expect(job.argv.join(' ')).toContain('oom_score_adj');
    expect(job.argv.slice(-3)).toEqual(argv);
    expect(job.applied).toEqual({ memory: 'hard', cpu: 'none', pids: 'hard', gpu: 'none' });
  });

  it('hard with cpu delegated: CPUQuota in percent of one core; root uses the system manager', () => {
    const facts = { ...ATLAS, root: true, delegated: new Set(['memory', 'cpu', 'pids'] as const) };
    const job = wrapJob('j', argv, limits, facts, enforcementFrom(facts));
    expect(job.argv).toContain('CPUQuota=150%');
    expect(job.argv).not.toContain('--user');
    expect(freezeArgv('cuck-job-j.scope', true, facts)).toEqual(['systemctl', 'freeze', 'cuck-job-j.scope']);
    expect(freezeArgv('cuck-job-j.scope', false, ATLAS)).toEqual(['systemctl', '--user', 'thaw', 'cuck-job-j.scope']);
  });

  it('weak: prlimit on the data segment only (never --nproc), no unit to freeze', () => {
    const facts = { ...ATLAS, systemdRun: false };
    const job = wrapJob('j', argv, limits, facts, enforcementFrom(facts));
    expect(job.argv.slice(0, 3)).toEqual(['prlimit', `--data=${String(2 * GIB)}`, '--']);
    expect(job.argv).not.toContain('--nproc=512');
    expect(job.applied.pids).toBe('none');
    expect(job.unit).toBeNull();
  });

  it('none: the command as it is (monitor only)', () => {
    const facts = { ...ATLAS, platform: 'darwin' as const };
    const job = wrapJob('j', argv, limits, facts, enforcementFrom(facts));
    expect(job.argv).toEqual(argv);
    expect(job.applied.memory).toBe('none');
  });

  it('unit names are what systemd accepts', () => {
    expect(scopeUnit('sandbox for p1:/x')).toBe('cuck-job-sandbox-for-p1--x.scope');
    expect(scopeUnit('x'.repeat(400)).length).toBeLessThanOrEqual(200);
  });
});
