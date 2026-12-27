/**
 * The clearance a deploy of this app's own deployment needs (self-update PLAN § 1.1, § 7.3): the self-update proof's
 * own result file (`node scripts/verify/self-update.ts --json <file>`, run on a throwaway project), which the operator
 * installs where the app reads it (`self.clearanceFile` in deploys.json). It clears only when it is that proof's
 * result, every outcome passed, and every leg AND every mutant this build requires is among them: a run with
 * `--no-mutants`, or an older proof that lacks a leg, does not clear. Read at every ask, so installing or removing
 * the file takes effect at once. (Restored from the archived server-mode clearance, L.11, with this plan's legs.)
 */
import { existsSync, readFileSync } from 'node:fs';
import type { ClearanceAnswer } from './protocol.ts';

export const SELF_UPDATE_VERIFY = 'self-update';

/** The legs and mutants a clearing run must have passed (scripts/verify/self-update.ts, PLAN § 7.3). */
export const REQUIRED_OUTCOMES = [
  'leg:build-capped',
  'leg:self-happy',
  'leg:build-fails',
  'leg:gate-fails',
  'leg:not-reversible',
  'leg:after-deployed',
  'leg:card-rules',
  'leg:runner-killed',
  'leg:watchdog-takes-over',
  'leg:rollback-onto-capable',
  'control:default-builder',
  'control:no-stop-grace',
  'control:no-runner',
  'mutant:pause-at-submit',
  'mutant:no-recover',
  'mutant:report-before-resume',
  'mutant:build-exit-ignored',
  'mutant:version-check-removed',
  'mutant:restore-skipped',
  'mutant:all-reversible',
  'mutant:agent-plan-trusted',
  'mutant:plan-check-removed',
  'mutant:restore-after-deployed',
  'mutant:card-bypassed',
  'mutant:policy-decides',
  'mutant:clearance-ignored',
  'mutant:code-ignored',
  'mutant:lock-ignored',
  'mutant:never-quiet',
] as const;

/** Whether a proof result clears a self-update (pure). */
export function judgeClearance(value: unknown, required: readonly string[] = REQUIRED_OUTCOMES): ClearanceAnswer {
  if (typeof value !== 'object' || value === null) return { cleared: false, why: 'the proof is not a verify result' };
  const r = value as Record<string, unknown>;
  if (r['verify'] !== SELF_UPDATE_VERIFY) return { cleared: false, why: `the proof is not ${SELF_UPDATE_VERIFY}'s` };
  const run = typeof r['run'] === 'string' ? r['run'] : '';
  const passedAt = typeof r['passedAt'] === 'string' ? r['passedAt'] : '';
  const outcomes = Array.isArray(r['outcomes']) ? (r['outcomes'] as unknown[]) : [];
  const passed = new Set<string>();
  for (const raw of outcomes) {
    if (typeof raw !== 'object' || raw === null) return { cleared: false, why: 'an outcome is malformed' };
    const o = raw as Record<string, unknown>;
    if (typeof o['id'] !== 'string' || typeof o['passed'] !== 'boolean')
      return { cleared: false, why: 'an outcome is malformed' };
    if (!o['passed']) return { cleared: false, why: `the proof's ${o['id']} did not pass` };
    passed.add(o['id']);
  }
  const missing = required.filter((id) => !passed.has(id));
  if (missing.length > 0) return { cleared: false, why: `the proof did not run ${missing.join(', ')}` };
  if (run === '' || passedAt === '') return { cleared: false, why: 'the proof names no run' };
  return { cleared: true, run, passedAt };
}

/** The clearance read from a file each time it is asked. */
export function fileClearance(file: string | null): { check(): Promise<ClearanceAnswer> } {
  return {
    check() {
      if (file === null || file === '')
        return Promise.resolve({ cleared: false, why: 'no self-update proof is installed (self.clearanceFile)' });
      if (!existsSync(file)) return Promise.resolve({ cleared: false, why: `no self-update proof at ${file}` });
      try {
        return Promise.resolve(judgeClearance(JSON.parse(readFileSync(file, 'utf8')) as unknown));
      } catch {
        return Promise.resolve({ cleared: false, why: 'the self-update proof is not JSON' });
      }
    },
  };
}
