/**
 * verify-runs (ledger A4.1, A4.2, A4.3, A4.4; DESIGN.md § Multi-machine test runs): multi-machine runs against the REAL
 * stack — the server, a runner on this machine's engine, and a paired worker on the disposable VM — each claim with a
 * mutant that weakens exactly it and must be caught (./mutants.ts).
 *
 *   node scripts/verify/runs.ts (or this file) [--only <check,…>] [--no-mutants] [--no-stack] [--e2e] [--json <file>]
 *
 * Needs: the engine socket and the coding image (cc-sandbox-node:24), and ssh to the VM (RUNS_WORKER_HOST, default
 * the scratch VM) with Node 24. Run it through `heavy --mem 8` (the sandboxes cap themselves). Nothing is installed on the VM: its whole footprint is one folder
 * under /tmp, removed at the end; roll the VM back after a session anyway (`ssh $RIG_HYPERVISOR qm rollback $RIG_SCRATCH_VMID clean`).
 *
 * | Claim | Check | Mutant (caught by the check) |
 * | --- | --- | --- |
 * | roles start in order, wait for readiness, get reachable addresses, artifacts come back, nothing is left | three-roles | no-order, no-readiness, no-addresses, no-artifacts |
 * | the timeout tears everything down: no container or process on either machine (probes seen working mid-run) | timeout-teardown | no-teardown |
 * | isolated: no address handed, no loopback or name reaches the server (A4.2) | net-isolated | isolated-shared, wide-addresses |
 * | run network: by name, through the relay to the VM's Direct role, nothing else; no inbound door (A4.2) | net-run | no-relay |
 * | two runs at once never reach each other; the run's own client does (A4.2) | net-run-apart | one-network |
 * | start_test_run goes through the reviewer | tool-gate | start-as-read |
 * | without a lease it is refused and nothing starts | tool-lease | no-level-check |
 * | the orchestrator, the tools and the view (four states, live updates) | unit suites | no-live-updates, unreachable-unsaid |
 * | the view at desktop and phone width, four states, live, axe (--e2e) | tests/e2e/shell/code.runs.spec.ts | — |
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { buildRunsService, installRunsService } from '../module.ts';
import { RunOrchestrator } from '../orchestrator.ts';
import { RUN_CHECKS, type RunsCheck } from './checks.ts';
import { HUB_MUTANTS, ORCHESTRATOR_MUTANTS, SOURCE_MUTANTS, TOOL_MUTANTS } from './mutants.ts';
import { NETWORK_CHECKS } from './network-checks.ts';
import { selfless, ssh, startRunsStack, type RunsStack } from './fixture.ts';
import { toolChecks } from './tool-checks.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

interface Row {
  readonly id: string;
  readonly kind: 'check' | 'mutant' | 'suite';
  readonly ok: boolean;
  readonly evidence: string;
  readonly seconds: number;
}

const rows: Row[] = [];

function vitest(files: readonly string[]): { readonly ok: boolean; readonly tail: string } {
  const result = spawnSync('pnpm', ['exec', 'vitest', 'run', '--project', 'unit', ...files, '--maxWorkers', '2'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  const out = stripVTControlCharacters(`${result.stdout}${result.stderr}`);
  return {
    ok: result.status === 0,
    tail: out
      .split('\n')
      .filter((line) => /Tests |Test Files /.test(line))
      .join('; '),
  };
}

async function timed(id: string, kind: Row['kind'], work: () => Promise<{ ok: boolean; evidence: string }>) {
  const started = Date.now();
  const { ok, evidence } = await work().catch((error: unknown) => ({ ok: false, evidence: String(error) }));
  rows.push({ id, kind, ok, evidence, seconds: Math.round((Date.now() - started) / 1000) });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${kind} ${id} (${String(rows.at(-1)?.seconds)} s): ${evidence.slice(0, 600)}`);
}

const marker = () => `vrun${randomBytes(5).toString('hex')}`;

/** Whatever a mutant left behind: its sandboxes, its processes on both machines, its leases. */
async function sweep(stack: RunsStack, mark: string): Promise<void> {
  for (const name of stack.containers()) execFileSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
  const networks = execFileSync('docker', ['network', 'ls', '-q', '--filter', 'label=cc.runner=code-stack-1'], {
    encoding: 'utf8',
  })
    .split('\n')
    .filter((line) => line.trim() !== '');
  if (networks.length > 0) execFileSync('docker', ['network', 'rm', ...networks], { stdio: 'ignore' });
  spawnSync('pkill', ['-f', mark]);
  await ssh(`pkill -f '${selfless(mark)}' || true`);
  await stack.api('POST', `/v1/machines/${stack.machineId}/kill`);
}

async function stackSuites(stack: RunsStack, only: ReadonlySet<string> | null, mutants: boolean): Promise<void> {
  const app = stack.stack.server.built.services;
  const real = () => buildRunsService(app, RunOrchestrator);
  const checks: readonly RunsCheck[] = [...RUN_CHECKS, ...NETWORK_CHECKS, ...toolChecks()];
  for (const check of checks.filter((c) => only === null || only.has(c.id))) {
    installRunsService(app, await real());
    await timed(check.id, 'check', async () => ({ ok: true, evidence: await check.run(stack, marker()) }));
  }
  if (!mutants) return;
  const stackChecks = [...RUN_CHECKS, ...NETWORK_CHECKS];
  const mutantRuns = [
    ...ORCHESTRATOR_MUTANTS.map((m) => ({ ...m, build: () => buildRunsService(app, m.Type) })),
    ...HUB_MUTANTS.map((m) => ({ ...m, build: () => buildRunsService(app, RunOrchestrator, m.Type) })),
  ];
  for (const mutant of mutantRuns.filter((m) => only === null || only.has(m.check))) {
    const check = stackChecks.find((candidate) => candidate.id === mutant.check);
    if (check === undefined) continue;
    const mark = marker();
    installRunsService(app, await mutant.build());
    await timed(mutant.id, 'mutant', async () => {
      try {
        await check.run(stack, mark);
        return { ok: false, evidence: `${mutant.what}: ${check.id} still passed` };
      } catch (error) {
        return { ok: true, evidence: `${mutant.what}: caught by ${check.id}: ${String(error).slice(0, 300)}` };
      } finally {
        await sweep(stack, mark);
      }
    });
  }
  for (const mutant of TOOL_MUTANTS.filter((m) => only === null || only.has(m.check))) {
    const check = toolChecks(mutant).find((candidate) => candidate.id === mutant.check);
    if (check === undefined) continue;
    const mark = marker();
    installRunsService(app, await real());
    await timed(mutant.id, 'mutant', async () => {
      try {
        await check.run(stack, mark);
        return { ok: false, evidence: `${mutant.what}: ${check.id} still passed` };
      } catch (error) {
        return { ok: true, evidence: `${mutant.what}: caught by ${check.id}: ${String(error).slice(0, 300)}` };
      } finally {
        await sweep(stack, mark);
      }
    });
  }
  installRunsService(app, await real());
}

function sourceMutants(): void {
  for (const mutant of SOURCE_MUTANTS) {
    const file = path.join(REPO_ROOT, mutant.file);
    const original = readFileSync(file, 'utf8');
    if (!original.includes(mutant.from)) {
      rows.push({
        id: mutant.id,
        kind: 'mutant',
        ok: false,
        evidence: `"${mutant.from}" is not in ${mutant.file}`,
        seconds: 0,
      });
      continue;
    }
    const started = Date.now();
    try {
      writeFileSync(file, original.replace(mutant.from, mutant.to));
      const result = vitest([mutant.test]);
      rows.push({
        id: mutant.id,
        kind: 'mutant',
        ok: !result.ok,
        evidence: `${mutant.what}: ${result.ok ? 'NOT caught' : 'caught'} (${result.tail})`,
        seconds: Math.round((Date.now() - started) / 1000),
      });
    } finally {
      writeFileSync(file, original);
    }
    console.log(`${rows.at(-1)?.ok === true ? 'PASS' : 'FAIL'} mutant ${mutant.id}: ${rows.at(-1)?.evidence ?? ''}`);
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      only: { type: 'string' },
      'no-mutants': { type: 'boolean' },
      'no-stack': { type: 'boolean' },
      e2e: { type: 'boolean' },
      json: { type: 'string' },
    },
  });
  const only = values.only === undefined ? null : new Set(values.only.split(','));
  const mutants = values['no-mutants'] !== true;
  if (only === null) {
    const unit = vitest(['tests/unit/runs', 'tests/unit/features/code/topology.test.tsx']);
    // The runner's run networks (A4.2): its own vitest project.
    const runner = spawnSync(
      'pnpm',
      ['exec', 'vitest', 'run', '--project', 'node', 'runner/src/run-network', '--maxWorkers', '2'],
      { cwd: REPO_ROOT, encoding: 'utf8' },
    );
    rows.push({
      id: 'runner run-network suite',
      kind: 'suite',
      ok: runner.status === 0,
      evidence: stripVTControlCharacters(`${runner.stdout}${runner.stderr}`)
        .split('\n')
        .filter((line) => /Tests |Test Files /.test(line))
        .join('; '),
      seconds: 0,
    });
    rows.push({ id: 'unit suites', kind: 'suite', ok: unit.ok, evidence: unit.tail, seconds: 0 });
    console.log(`${unit.ok ? 'PASS' : 'FAIL'} suite unit: ${unit.tail}`);
    if (mutants) sourceMutants();
  }
  if (values['no-stack'] !== true) {
    const stack = await startRunsStack();
    try {
      await stackSuites(stack, only, mutants);
    } finally {
      await stack.stop();
    }
  }
  if (values.e2e === true) {
    const e2e = spawnSync(
      'pnpm',
      [
        'exec',
        'playwright',
        'test',
        'tests/e2e/shell/code.runs.spec.ts',
        '--project=chromium',
        '--project=pixel',
        '--workers=2',
      ],
      { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, E2E_LANE: 'mine' } },
    );
    const tail = `${e2e.stdout}${e2e.stderr}`
      .split('\n')
      .filter((line) => /passed|failed|flaky|skipped/.test(line))
      .join('; ');
    rows.push({
      id: 'e2e code.runs (chromium, pixel)',
      kind: 'suite',
      ok: e2e.status === 0,
      evidence: tail,
      seconds: 0,
    });
    console.log(`${e2e.status === 0 ? 'PASS' : 'FAIL'} suite e2e: ${tail}`);
  }
  if (values.json !== undefined) writeFileSync(values.json, JSON.stringify(rows, null, 2));
  const failed = rows.filter((row) => !row.ok);
  console.log(`\nverify-runs: ${String(rows.length - failed.length)} of ${String(rows.length)} green`);
  return failed.length === 0 ? 0 : 1;
}

process.exitCode = await main(process.argv.slice(2));
