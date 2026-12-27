/**
 * verify-self-update's pure parts (scripts/verify/lib/self-update-result.ts): the guard that keeps the proof off the
 * real site, the result file the app's clearance reads, and the builder-caps judgement.
 */
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REQUIRED_OUTCOMES as APP_REQUIRED } from '../../../server/features/deploys/self-clearance.ts';
import {
  capsHold,
  scopeHolds,
  guardSite,
  p95,
  readSite,
  REQUIRED_OUTCOMES,
  resultFile,
  SELF_UPDATE_VERIFY,
} from '../../../scripts/verify/lib/self-update-result.ts';

const proof = { composeProject: 'ccsu-proof', image: 'ccsu-proof-serve', targetId: 'ccsu-proof', dataDir: '/x' };

describe('the proof never runs against the real site', () => {
  it('lets a throwaway site through', () => {
    expect(guardSite(proof)).toBeNull();
  });
  it("refuses the real site's project, image or target, and a site not named as a proof", () => {
    expect(guardSite({ ...proof, composeProject: 'cuckcode' })).toMatch(/real site/);
    expect(guardSite({ ...proof, image: 'cuckcode-serve' })).toMatch(/real site/);
    expect(guardSite({ ...proof, targetId: 'cuckcode' })).toMatch(/real site/);
    expect(guardSite({ ...proof, composeProject: 'staging', image: 'staging-serve' })).toMatch(/"proof"/);
  });
  it('the negative control: with nothing protected, the real names would pass the name check alone', () => {
    const real = {
      composeProject: 'cuckcode-proof',
      image: 'cuckcode-serve-proof',
      targetId: 'cuckcode',
      dataDir: '/x',
    };
    expect(guardSite(real)).not.toBeNull();
    expect(guardSite(real, { composeProjects: [], images: [], targetIds: [] })).toBeNull();
  });
});

describe('the result file', () => {
  const all = REQUIRED_OUTCOMES.map((id) => ({ id, passed: true, evidence: 'ok' }));
  const now = new Date('2026-11-23T12:00:00Z');
  it('clears only with every leg and mutant present and passed', () => {
    expect(resultFile('r1', all, now)).toMatchObject({
      verify: SELF_UPDATE_VERIFY,
      run: 'r1',
      passedAt: now.toISOString(),
    });
    expect(resultFile('r1', all.slice(1), now).passedAt).toBe('');
    expect(
      resultFile(
        'r1',
        all.filter((o) => !o.id.startsWith('mutant:')),
        now,
      ).passedAt,
    ).toBe('');
    expect(
      resultFile('r1', [...all.slice(1), { id: all[0]?.id ?? '', passed: false, evidence: 'no' }], now).passedAt,
    ).toBe('');
  });
  it('requires a mutant for each leg that names one, and every leg of the plan', () => {
    expect(REQUIRED_OUTCOMES).toContain('leg:build-capped');
    expect(REQUIRED_OUTCOMES).toContain('control:default-builder');
    expect(REQUIRED_OUTCOMES).toContain('mutant:restore-after-deployed');
    expect(REQUIRED_OUTCOMES).toContain('mutant:code-ignored');
    expect(REQUIRED_OUTCOMES.filter((id) => id.startsWith('leg:'))).toHaveLength(10);
  });
  it('is exactly the list the app’s clearance requires (one list, two readers)', () => {
    expect([...REQUIRED_OUTCOMES].sort()).toEqual([...APP_REQUIRED].sort());
  });
});

describe('the builder caps and the latency sample', () => {
  const want = { memoryBytes: 8 * 1024 ** 3, cpus: 2, slice: 'cc-build.slice' };
  it('holds only for the configured memory, CPU quota and period, and cgroup parent (cgroupfs driver)', () => {
    expect(capsHold('8589934592|200000|100000|cc-build.slice|128\n', want)).toBe(true);
    expect(capsHold('0|0|0||0', want)).toBe(false);
    expect(capsHold('8589934592|400000|100000|cc-build.slice|128', want)).toBe(false);
    expect(capsHold('8589934592|200000|100000|system.slice|128', want)).toBe(false);
    // The systemd driver's answer is not the cgroupfs one: no parent means the slice was not applied.
    expect(capsHold('8589934592|200000|100000||128', want)).toBe(false);
  });
  it('under the systemd driver: its own scope, no parent, the low CPU weight', () => {
    expect(capsHold('8589934592|200000|100000||128\n', want, 'systemd')).toBe(true);
    expect(capsHold('8589934592|200000|100000||1024', want, 'systemd')).toBe(false);
    expect(capsHold('8589934592|200000|100000||0', want, 'systemd')).toBe(false);
    expect(capsHold('0|0|0||0', want, 'systemd')).toBe(false);
    expect(capsHold('8589934592|200000|100000|cc-build.slice|128', want, 'systemd')).toBe(false);
  });
  it('reads the scope the kernel enforces', () => {
    const shown = 'Slice=system.slice\nCPUWeight=21\nCPUQuotaPerSecUSec=2s\nMemoryMax=8589934592\n';
    expect(scopeHolds(shown, want)).toBe(true);
    expect(scopeHolds(shown.replace('2s', 'infinity'), want)).toBe(false);
    expect(scopeHolds(shown.replace('8589934592', 'infinity'), want)).toBe(false);
  });
  it('takes the 95th percentile', () => {
    expect(p95([])).toBe(0);
    expect(p95([...Array.from({ length: 19 }, () => 10), 500])).toBe(10);
    expect(p95([...Array.from({ length: 18 }, () => 10), 500, 500])).toBe(500);
  });
  it('reads a site file without running it', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'ccsu-site-'));
    try {
      const file = path.join(dir, 'site.env');
      writeFileSync(file, '# c\nCCSU_REPO=/srv/a repo/$(id)\nCCSU_IMAGE="x"\n');
      expect(readSite(file)).toEqual({ CCSU_REPO: '/srv/a repo/$(id)', CCSU_IMAGE: 'x' });
      writeFileSync(file, 'PATH=/x\n');
      expect(() => readSite(file)).toThrow(/CCSU_/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
