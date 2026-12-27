/**
 * D.4, a worker's Direct leases under the machine's OWN memory gate (./gate.ts): the prefix is parsed and filled
 * (memory in whole GiB rounded up, the lease id), the enforcer reports memory hard and nothing else, and a real
 * command, a background process and a lease with no request all run THROUGH the gate's command line — with the
 * no-gate host as the negative control (the same command never touches the gate).
 */
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeToolHost } from '../index.ts';
import { createEnforcer, gateArgv, parseGatePrefix, type EnforcementFacts } from './index.ts';

const GIB = 1024 ** 3;
const FACTS: EnforcementFacts = {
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
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('the lease prefix', () => {
  it('splits on whitespace and refuses an unknown placeholder', () => {
    expect(parseGatePrefix('  heavy --mem {mem} --name cc-lease:{id} --  ')).toEqual([
      'heavy',
      '--mem',
      '{mem}',
      '--name',
      'cc-lease:{id}',
      '--',
    ]);
    expect(parseGatePrefix('')).toBeNull();
    expect(parseGatePrefix(undefined)).toBeNull();
    expect(() => parseGatePrefix('heavy --mem {memory} --')).toThrow(/unknown placeholder \{memory\}/);
  });

  it('fills memory in whole GiB rounded up, the lease id made safe, and appends the command', () => {
    const argv = gateArgv(
      {
        prefix: ['cc-job', '--mem', '{mem}G', '--name', 'cc-lease:{id}', '{memMiB}', '{cores}', '--'],
        leaseId: 's/1 x',
      },
      { memoryBytes: 6 * GIB + 1, cores: 1.5 },
      'cmd-1',
      ['/bin/sh', '-c', 'true'],
    );
    expect(argv).toEqual([
      'cc-job',
      '--mem',
      '7G',
      '--name',
      'cc-lease:s-1-x',
      '6145',
      '2',
      '--',
      '/bin/sh',
      '-c',
      'true',
    ]);
  });

  it('under a gate the enforcer reports memory hard and cpu and pids not capped, and makes no unit', async () => {
    const enforcer = await createEnforcer(null, FACTS, { prefix: ['gate', '--mem', '{mem}', '--'] });
    expect(enforcer.report).toEqual({ memory: 'hard', cpu: 'none', pids: 'none', gpu: 'none' });
    // A lease with no request is held to the default, never run past the gate.
    expect(enforcer.limits).not.toBeNull();
    const job = enforcer.wrap('cmd-1', ['/bin/sh', '-c', 'true']);
    expect(job.unit).toBeNull();
    expect(job.argv).toEqual(['gate', '--mem', '4', '--', '/bin/sh', '-c', 'true']);
    // The mutant guard: without the gate the same limits make the worker's own systemd scope.
    const own = await createEnforcer({ memoryBytes: GIB, cores: 1 }, FACTS);
    expect(own.wrap('cmd-1', ['true']).argv[0]).toBe('systemd-run');
  });
});

describe.skipIf(process.platform !== 'linux')('a real command under a gate', () => {
  async function setup(): Promise<{ root: string; gate: string; log: string }> {
    const root = await mkdtemp(path.join(os.tmpdir(), 'cc-d1-gate-'));
    dirs.push(root);
    const log = path.join(root, 'gate.log');
    const gate = path.join(root, 'fake-gate');
    // A stand-in for heavy / ci-run / cc-job: records how it was called, then runs the command.
    await writeFile(
      gate,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nwhile [ "$1" != "--" ]; do shift; done; shift\nexec "$@"\n`,
    );
    await chmod(gate, 0o755);
    return { root, gate, log };
  }

  for (const gated of [true, false]) {
    it(`cmd.run and proc.spawn ${gated ? 'run through the gate' : 'never touch it without one (control)'}`, async () => {
      const { root, gate, log } = await setup();
      const host = await createNodeToolHost({
        root,
        env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
        permissions: { mode: 'bypass', allowBypass: true },
        enforce: {
          limits: { memoryBytes: 8 * GIB, cores: 2 },
          facts: { ...FACTS, systemdRun: false, prlimit: false },
          // The control runs background processes like any command too (no real systemd scope in a unit test);
          // under the gate nothing says so: the gate itself must route them through its command line.
          ...(gated
            ? { gate: { prefix: [gate, '--mem', '{mem}', '--name', 'cc-lease:{id}', '--'], leaseId: 'L1' } }
            : { longLived: false }),
        },
      });
      try {
        await host.call({ id: '1', tool: 'cmd.run', input: { command: 'echo ran > ran.txt' } });
        await host.call({ id: '2', tool: 'proc.spawn', input: { command: 'echo bg > bg.txt' } });
        for (let i = 0; i < 50; i += 1) {
          const done = await readFile(path.join(root, 'bg.txt'), 'utf8').catch(() => '');
          if (done !== '') break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        expect(await readFile(path.join(root, 'ran.txt'), 'utf8')).toBe('ran\n');
        expect(await readFile(path.join(root, 'bg.txt'), 'utf8')).toBe('bg\n');
        const calls = await readFile(log, 'utf8').catch(() => '');
        if (gated) {
          const lines = calls.trim().split('\n');
          expect(lines).toHaveLength(2);
          for (const line of lines) expect(line).toMatch(/^--mem 8 --name cc-lease:L1 -- \/bin\/(ba)?sh -c /);
        } else expect(calls).toBe('');
      } finally {
        await host.dispose();
      }
    });
  }
});
