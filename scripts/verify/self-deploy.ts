/**
 * verify-self-deploy, the RUNNER legs (ledger A3.20, A3.21; DESIGN.md § Verification): the detached deploy
 * runner, its watchdog and its status page against a REAL Docker engine and a throwaway compose project of tiny test
 * images, with real processes killed, stopped and continued. Every check passes as built and fails against its
 * mutant (./lib/self-deploy-mutants.ts); the negative control (the same deploy run inside a hub request, no runner)
 * must be left half done when the hub is killed.
 *
 *   node scripts/verify/self-deploy.ts [--only <check,…>] [--json <file>] [--base-image cc-sandbox-node:24] [--no-mutants]
 *
 * Needs: the docker CLI with compose, and the base image locally (never pulled). Run it on the CI VM through rq:
 *   rq run --class linux --rig <ci-vm> --tier T1 --mem 4 --name cc20-self-deploy --cwd <worktree> -- node scripts/verify/self-deploy.ts
 * NEVER against a real site: every image, container and port is this run's own.
 *
 * The legs of a target that updates ITSELF (restore before `deployed` only, the person's code, pinned health checks,
 * the plan-check's plan file, the lock shared with the watchdog) are in ./lib/self-deploy-self-update.ts; they need
 * `git`, `flock` and `openssl` besides Docker.
 *
 * The session-resume and worker-reattach legs (A3.22) are scripts/verify/self-upgrade.ts.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { auditCopyLeg, CHECKS, negativeControl, type CheckResult } from './lib/self-deploy-checks.ts';
import { buildImages, removeImages, type Run } from './lib/self-deploy-fixture.ts';

const { values } = parseArgs({
  options: {
    only: { type: 'string' },
    json: { type: 'string' },
    'base-image': { type: 'string', default: 'cc-sandbox-node:24' },
    'no-mutants': { type: 'boolean', default: false },
  },
});

interface Outcome {
  readonly id: string;
  readonly claim: string;
  readonly passed: boolean;
  readonly evidence: string;
  readonly mutant: string | null;
  readonly mutantCaught: boolean | null;
  readonly mutantEvidence: string | null;
  readonly seconds: number;
}

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

async function attempt(body: () => Promise<CheckResult>): Promise<CheckResult> {
  try {
    return await body();
  } catch (error) {
    return { ok: false, evidence: `threw: ${error instanceof Error ? error.message : String(error)}` };
  }
}

async function main(): Promise<number> {
  const id = `ccsd${String(process.pid)}${Math.random().toString(36).slice(2, 6)}`;
  const run: Run = { id, scratch: mkdtempSync(path.join(tmpdir(), `${id}-`)), baseRepo: `${id}/app` };
  const only = values.only === undefined ? null : new Set(values.only.split(','));
  const outcomes: Outcome[] = [];
  say(`verify-self-deploy run ${id} (scratch ${run.scratch})`);
  try {
    await buildImages(run, values['base-image']);
    say(`built test images ${run.baseRepo}:{v1,v2,v4,v3broken} from ${values['base-image']}`);
    for (const check of CHECKS) {
      if (only !== null && !only.has(check.id)) continue;
      const started = Date.now();
      say(`\n▶ ${check.id}: ${check.claim}`);
      const built = await attempt(() => check.run(run, 'none'));
      say(`  ${built.ok ? 'PASS' : 'FAIL'} ${built.evidence}`);
      const mutants: { readonly name: string; readonly result: CheckResult }[] = [];
      if (!values['no-mutants']) {
        for (const name of [check.mutant, ...(check.moreMutants ?? [])]) {
          const result = await attempt(() => check.run(run, name));
          say(`  mutant ${name} (${check.mutantIn}): ${result.ok ? 'NOT CAUGHT' : 'caught'}: ${result.evidence}`);
          mutants.push({ name, result });
        }
      }
      outcomes.push({
        id: check.id,
        claim: check.claim,
        passed: built.ok,
        evidence: built.evidence,
        mutant: mutants.length === 0 ? null : mutants.map((m) => m.name).join(', '),
        mutantCaught: mutants.length === 0 ? null : mutants.every((m) => !m.result.ok),
        mutantEvidence: mutants.length === 0 ? null : mutants.map((m) => `${m.name}: ${m.result.evidence}`).join(' | '),
        seconds: Math.round((Date.now() - started) / 1000),
      });
    }
    if (only === null || only.has('audit-copy')) {
      const started = Date.now();
      say('\n▶ audit-copy: status-page actions are copied into the hub audit once it answers');
      const result = await attempt(() => auditCopyLeg(run));
      say(`  ${result.ok ? 'PASS' : 'FAIL'} ${result.evidence}`);
      outcomes.push({
        id: 'audit-copy',
        claim: 'the action log reaches the hub audit once it answers',
        passed: result.ok,
        evidence: result.evidence,
        mutant: null,
        mutantCaught: null,
        mutantEvidence: null,
        seconds: Math.round((Date.now() - started) / 1000),
      });
    }
    if (only === null || only.has('negative-control')) {
      const started = Date.now();
      say('\n▶ negative control: the same deploy inside a hub request, no runner, hub killed at post:settle');
      const result = await attempt(() => negativeControl(run));
      say(`  ${result.ok ? 'HALF DONE (as expected)' : 'NOT half done (the control is broken)'}: ${result.evidence}`);
      outcomes.push({
        id: 'negative-control',
        claim: 'without the runner, killing the hub leaves the deploy half done',
        passed: result.ok,
        evidence: result.evidence,
        mutant: null,
        mutantCaught: null,
        mutantEvidence: null,
        seconds: Math.round((Date.now() - started) / 1000),
      });
    }
  } finally {
    await removeImages(run).catch((error: unknown) => {
      say(`cleanup: ${String(error)}`);
    });
    rmSync(run.scratch, { recursive: true, force: true });
  }
  const failed = outcomes.filter((o) => !o.passed || o.mutantCaught === false);
  say(
    `\n${String(outcomes.length - failed.length)}/${String(outcomes.length)} legs green${failed.length === 0 ? '' : `; failed: ${failed.map((o) => o.id).join(', ')}`}`,
  );
  if (values.json !== undefined) writeFileSync(values.json, JSON.stringify({ run: id, outcomes }, null, 2));
  return failed.length === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exit(2);
  },
);
