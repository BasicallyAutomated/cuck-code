/**
 * verify-worker-lanes (ledger A3.13, A3.14's worker leg, A3.23): lanes on workers, secrets delivered to a worker's
 * commands, and screenshots from a worker, run as the suites that hold them, then source MUTANTS — each one wrong in
 * one specific way — every one of which must make those suites fail.
 *
 *   node scripts/verify/worker-lanes.ts [--remote $RIG_SCRATCH]   (through `heavy --mem 6`; it rewrites source files
 *                                                               for a moment and restores them: never two at once)
 *
 * `--remote $RIG_SCRATCH` puts the worker on the DISPOSABLE VM (the real one-file command line, dialling the hub
 * through an SSH reverse tunnel, a real Xvfb for the screenshots; server/features/machines/remote-worker.ts). Roll
 * the VM back afterwards: `ssh $RIG_HYPERVISOR qm rollback $RIG_SCRATCH_VMID clean`. Each test file has a SQLite database of its own.
 *
 * | Claim | Where | Mutants |
 * | --- | --- | --- |
 * | a lane placed on a worker clones, edits, commits and pushes its branch back; the lanes view sees it there | lanes-on-workers.test.ts | the record never moves, the git service skipped |
 * | a lane cannot push another lane's branch | lanes-on-workers.test.ts | any lease pushes any lane (hub), a branch its folder was not cloned for (worker) |
 * | a worker command gets a secret by name at the boundary; output, tool results, transcript, command line, audit and logs never hold it | verify-worker-secrets.test.ts | value in the command line, resolved at build, a secret-shaped carrier, no delivery, redaction removed |
 * | screenshot_page on a worker returns an image block through the lease; refused without one | screen.test.ts, conformance/worker-screen.test.ts | any lease of the person serves any session, the frame sent unannounced, bytes not checked |
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from '../lib/paths.ts';
import { rig } from '../private-infra-rigs.ts';

const { values } = parseArgs({ options: { remote: { type: 'string' } } });
const SCRATCH = rig('RIG_SCRATCH');
if (values.remote !== undefined && values.remote !== SCRATCH) {
  process.stderr.write(`verify-worker-lanes: --remote names only the disposable target (${SCRATCH})\n`);
  process.exit(2);
}

const ENV = {
  ...process.env,
  ...(values.remote === undefined ? {} : { CC_REMOTE_WORKER: values.remote }),
};

const SUITES = [
  ['server', 'server/features/machines/lanes-on-workers.test.ts', 'server/features/machines/screen.test.ts'],
  ['node', 'packages/tool-host/conformance/worker-screen.test.ts'],
] as const;

const M = 'server/features/machines';
const S = 'server/features/project-secrets';
const MUTANTS: readonly { readonly name: string; readonly file: string; readonly from: string; readonly to: string }[] =
  [
    {
      name: 'any lease pushes any lane',
      file: `${M}/lanes-on-workers.ts`,
      from: 'if (lane.tree.machineId !== lease.machineId || lane.tree.leaseId !== lease.id)',
      to: 'if (lane.tree.machineId === ("never" as string))',
    },
    {
      name: 'the worker pushes a branch its lane folder was not cloned for',
      file: 'packages/cli/src/worker/lanes.ts',
      from: 'if (found.branch !== order.branch)',
      to: 'if (found.branch === ("never" as string))',
    },
    {
      name: 'a placed lane’s record never moves',
      file: `${M}/lanes-on-workers.ts`,
      from: 'tree: { path: folder, machineId: lease.machineId, leaseId: lease.id },',
      to: 'tree: current.tree,',
    },
    {
      name: 'the pushed bundle skips the git service',
      file: `${M}/sync.ts`,
      from: 'collected = await target.git.collect({ bundle: relative(name), branch: target.branch, expected: target.base });',
      to: 'collected = { head: result.head, commits: [] };',
    },
    {
      name: 'a secret’s value in the command line',
      file: `${S}/worker-boundary.ts`,
      from: 'assign.push(`${name}="$${carrier}"`);',
      to: 'assign.push(`${name}=${quoted(value)}`);',
    },
    {
      name: 'a secret-shaped carrier (the worker’s host drops it)',
      file: `${S}/worker-boundary.ts`,
      from: "const CARRIER = 'CC_SV_';",
      to: "const CARRIER = 'SECRET_';",
    },
    {
      name: 'no delivery: the worker command runs without its secrets',
      file: `${S}/worker-boundary.ts`,
      from: 'if (delivery === null) return port.call(call, options);',
      to: 'if (delivery !== undefined) return port.call(call, options);',
    },
    {
      name: 'any lease of the person serves any session’s screenshot',
      file: `${M}/service.ts`,
      from: 'if (lease.sessionId !== sessionId || lease.userId !== userId) continue;',
      to: 'if (lease.userId !== userId) continue;',
    },
    {
      name: 'screen.capture sent to a worker that does not announce it',
      file: 'packages/tool-host/src/wire/worker-hub.ts',
      from: "const refused = checkPeerFrame('screen.capture', this.#peer);",
      to: 'const refused = null;',
    },
    {
      name: 'screenshot bytes taken unchecked',
      file: 'packages/tool-host/src/wire/worker-calls13.ts',
      from: 'if (data.byteLength !== expect.result.bytes || hash !== expect.result.sha256)',
      to: 'if (hash === "never")',
    },
  ];

function run(project: string, files: readonly string[], quiet: boolean): boolean {
  const result = spawnSync('pnpm', ['exec', 'vitest', 'run', '--project', project, ...files], {
    cwd: REPO_ROOT,
    env: ENV,
    stdio: quiet ? 'pipe' : 'inherit',
    encoding: 'utf8',
  });
  return result.status === 0;
}

let suitesRed = 0;
for (const [project, ...files] of SUITES) {
  process.stdout.write(`\n━━ verify-worker-lanes: ${project} ${files.join(' ')}\n`);
  if (!run(project, files, false)) suitesRed += 1;
}

let caught = 0;
let missing = 0;
for (const mutant of MUTANTS) {
  const file = path.join(REPO_ROOT, mutant.file);
  const source = readFileSync(file, 'utf8');
  if (!source.includes(mutant.from)) {
    process.stdout.write(`MUTANT ${mutant.name}: its pattern is gone from ${mutant.file}\n`);
    missing += 1;
    continue;
  }
  writeFileSync(file, source.replace(mutant.from, mutant.to));
  let killed: boolean;
  try {
    killed = SUITES.some(([project, ...files]) => !run(project, files, true));
  } finally {
    writeFileSync(file, source);
  }
  process.stdout.write(`MUTANT ${mutant.name}: ${killed ? 'caught' : 'SURVIVED'}\n`);
  if (killed) caught += 1;
}

process.stdout.write(
  `\nverify-worker-lanes${values.remote === undefined ? '' : ` (worker on ${values.remote})`}: suites ` +
    `${String(SUITES.length - suitesRed)}/${String(SUITES.length)} green, mutants caught ${String(caught)}/${String(MUTANTS.length)}\n`,
);
process.exitCode = suitesRed === 0 && missing === 0 && caught === MUTANTS.length ? 0 : 1;
