/**
 * A2b.17: reading the engine's memory group from cgroup trees we lay out (no real group is touched): the cap is the
 * smallest `memory.max` on the way to the root, swap is called out, a namespaced container's root is its own group,
 * and a machine without cgroup v2 reads as not capped. PSI files parse to their avg10.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ancestors,
  parseLimit,
  parseOwnCgroup,
  parsePressure,
  readGroupUsage,
  readMemoryGroup,
  statField,
} from './index.ts';

const GIB = 1024 ** 3;
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function tree(own: string, files: Record<string, string>): Promise<{ root: string; self: string }> {
  const base = await mkdtemp(path.join(os.tmpdir(), 'cc50-cg-'));
  dirs.push(base);
  const root = path.join(base, 'cg');
  await mkdir(root, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
  const self = path.join(base, 'self-cgroup');
  await writeFile(self, `0::${own}\n`);
  return { root, self };
}

describe('the engine group', () => {
  it('parses limits, the own path and the ancestors', () => {
    expect(parseLimit('max\n')).toBeNull();
    expect(parseLimit('1073741824\n')).toBe(GIB);
    expect(parseLimit(null)).toBeNull();
    expect(parseOwnCgroup('0::/user.slice/a.scope\n')).toBe('/user.slice/a.scope');
    expect(parseOwnCgroup('0::/\n')).toBe('/');
    expect(parseOwnCgroup('1:memory:/x\n')).toBeNull();
    expect(ancestors('/cg', '/a/b')).toEqual(['/cg/a/b', '/cg/a', '/cg']);
  });

  it('a scope with MemoryMax and MemorySwapMax=0: capped at its own limit, no swap', async () => {
    const own = '/user.slice/user-1000.slice/user@1000.service/app.slice/cuck-engine-1.scope';
    const { root, self } = await tree(own, {
      'cgroup.controllers': 'cpu memory pids',
      [`${own}/memory.max`]: String(2 * GIB),
      [`${own}/memory.swap.max`]: '0',
      'user.slice/memory.max': 'max',
    });
    const group = await readMemoryGroup({ cgroupRoot: root, procSelfCgroup: self });
    expect(group).toMatchObject({ capped: true, swapCapped: true, maxBytes: 2 * GIB, problem: null, path: own });
    expect(group.cappedDir).toBe(path.join(root, own));
  });

  it('a cap on an ANCESTOR holds the engine too, and the smallest one wins', async () => {
    const own = '/system.slice/app.service';
    const { root, self } = await tree(own, {
      'cgroup.controllers': 'memory',
      [`${own}/memory.max`]: 'max',
      'system.slice/memory.max': String(3 * GIB),
      'system.slice/memory.swap.max': '0',
    });
    const group = await readMemoryGroup({ cgroupRoot: root, procSelfCgroup: self });
    expect(group.maxBytes).toBe(3 * GIB);
    expect(group.cappedDir).toBe(path.join(root, 'system.slice'));
  });

  it('a namespaced container: `0::/` and the mounted root holds the container limit', async () => {
    const { root, self } = await tree('/', {
      'cgroup.controllers': 'memory pids',
      'memory.max': String(4 * GIB),
      'memory.swap.max': '0',
    });
    expect(await readMemoryGroup({ cgroupRoot: root, procSelfCgroup: self })).toMatchObject({
      capped: true,
      maxBytes: 4 * GIB,
      problem: null,
    });
  });

  it('uncapped (the real root has no memory.max): not_capped, the warning case', async () => {
    const own = '/user.slice/user-1000.slice/session-4.scope';
    const { root, self } = await tree(own, { 'cgroup.controllers': 'memory', [`${own}/memory.max`]: 'max' });
    expect(await readMemoryGroup({ cgroupRoot: root, procSelfCgroup: self })).toMatchObject({
      capped: false,
      problem: 'not_capped',
    });
  });

  it('no cgroup v2 mounted: no_cgroup_v2', async () => {
    const { root, self } = await tree('/x', {});
    expect((await readMemoryGroup({ cgroupRoot: root, procSelfCgroup: self })).problem).toBe('no_cgroup_v2');
  });

  it('usage leaves out droppable cache, and reads the peak and oom kills', async () => {
    const { root } = await tree('/', {
      'memory.current': String(GIB),
      'memory.stat': 'anon 600\ninactive_file 268435456\nactive_file 10\n',
      'memory.peak': String(2 * GIB),
      'memory.events': 'low 0\nhigh 0\nmax 4\noom 1\noom_kill 1\n',
    });
    expect(await readGroupUsage(root)).toEqual({
      usedBytes: GIB - 268435456,
      currentBytes: GIB,
      peakBytes: 2 * GIB,
      oomKills: 1,
    });
    expect(statField('oom_kill 3\n', 'oom_kill')).toBe(3);
  });

  it('PSI: some and full avg10', () => {
    expect(
      parsePressure('some avg10=12.50 avg60=3.00 avg300=1.00 total=1\nfull avg10=4.25 avg60=0 avg300=0 total=0\n'),
    ).toEqual({ some10: 12.5, full10: 4.25 });
    expect(parsePressure('nonsense')).toBeNull();
  });
});
