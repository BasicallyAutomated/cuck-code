/**
 * verify-ssh-targets (ledger A6.1, A6.2): SSH targets through a paired worker, run as the suites that hold them, then
 * source MUTANTS, each wrong in one specific way, every one of which must make those suites fail.
 *
 *   node scripts/verify/ssh-targets.ts   (through `heavy --mem 6`; it rewrites source files for a moment and restores
 *                                         them: never two at once)
 *
 * The server suites run against the DISPOSABLE target only (`CC_SSH_TARGET=$RIG_SCRATCH`, the scratch VM; the worker runs in
 * process and SSHes to it). Roll the VM back afterwards: `ssh $RIG_HYPERVISOR qm rollback $RIG_SCRATCH_VMID clean`. Each test file has a SQLite database of its own.
 *
 * | Claim | Where | Mutants |
 * | --- | --- | --- |
 * | a command reaches the target through the worker; the credential is in the call's env only, scrubbed from output | verify-ssh-targets.test.ts | the key on the command line, output not scrubbed |
 * | the host key is pinned: a mismatch is refused before anything runs, audited and logged | verify-ssh-targets.test.ts, ssh.test.ts | host key checking off |
 * | a read runs without asking; a read lease refuses a write | verify-ssh-levels.test.ts, levels.test.ts | every command a read, the lease's level not checked |
 * | in auto, every write goes to the person whatever the reviewer says | verify-ssh-levels.test.ts, ssh/ssh.test.ts | the reviewer's screen removed |
 * | the kill switch stops a running command; a command without the session's lease is refused | verify-ssh-levels.test.ts | the kill switch ends nothing, any lease of the person serves any session |
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../lib/paths.ts';
import { rig } from '../private-infra-rigs.ts';

const ENV = { ...process.env, CC_SSH_TARGET: rig('RIG_SCRATCH') };

const T = 'server/features/ssh-targets';
const SUITES = [
  ['server', `${T}/verify-ssh-targets.test.ts`, `${T}/verify-ssh-levels.test.ts`],
  ['node', 'packages/cli/src/worker/ssh.test.ts', 'packages/agent-runtime/src/tools/ssh/ssh.test.ts'],
  ['unit', 'tests/unit/ssh-targets/levels.test.ts'],
] as const;

const MUTANTS: readonly { readonly name: string; readonly file: string; readonly from: string; readonly to: string }[] =
  [
    {
      name: 'the private key on the command line',
      file: `${T}/service.ts`,
      from: 'command: sshScript({ ...target, user: target.username, hostKey: pinned, command: request.command }),',
      to: 'command: `${sshScript({ ...target, user: target.username, hostKey: pinned, command: request.command })} # ${value}`,',
    },
    {
      name: 'the device’s output not scrubbed of the credential',
      file: `${T}/outcome.ts`,
      from: '    output: registry.scrub(cleanTerminalOutput(output.stdout)),\n    truncated: output.truncated,',
      to: '    output: cleanTerminalOutput(output.stdout),\n    truncated: output.truncated,',
    },
    {
      name: 'host key checking off (the pin not enforced)',
      file: 'packages/cli/src/worker/ssh.ts',
      from: '-o StrictHostKeyChecking=yes',
      to: '-o StrictHostKeyChecking=no',
    },
    {
      name: 'every command a read',
      file: `${T}/levels.ts`,
      from: 'export function classifyCommand(command: string, readPrefixes: readonly string[]): CommandClass {\n',
      to: "export function classifyCommand(command: string, readPrefixes: readonly string[]): CommandClass {\n  if (command !== '\\0') return 'read';\n",
    },
    {
      name: 'the lease’s level not checked',
      file: `${T}/service.ts`,
      from: 'if (!sshAtLeast(now.level, needed) || !sshAtLeast(lease.level, needed))',
      to: 'if (!sshAtLeast(now.level, needed))',
    },
    {
      name: 'a write allowed without escalation (the reviewer’s screen removed)',
      file: 'packages/agent-runtime/src/gate/reviewer.ts',
      from: '  networkWriteScreen,\n',
      to: '',
    },
    {
      name: 'the kill switch ends nothing',
      file: `${T}/service.ts`,
      from: "      await this.#end(lease, 'killed', actor.userId);\n      ended += 1;",
      to: '      ended += 1;',
    },
    {
      name: 'any lease of the person serves any session',
      file: `${T}/service.ts`,
      from: 'if (lease.userId !== userId || lease.sessionId !== sessionId) continue;',
      to: 'if (lease.userId !== userId) continue;',
    },
  ];

function run(project: string, files: readonly string[], quiet: boolean): boolean {
  const result = spawnSync('node_modules/.bin/vitest', ['run', '--project', project, ...files], {
    cwd: REPO_ROOT,
    env: ENV,
    stdio: quiet ? 'pipe' : 'inherit',
    encoding: 'utf8',
  });
  return result.status === 0;
}

let suitesRed = 0;
for (const [project, ...files] of SUITES) {
  process.stdout.write(`\n━━ verify-ssh-targets: ${project} ${files.join(' ')}\n`);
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
  const failed: string[] = [];
  try {
    for (const [project, ...files] of SUITES) if (!run(project, files, true)) failed.push(project);
  } finally {
    writeFileSync(file, source);
  }
  const killed = failed.length > 0;
  process.stdout.write(`MUTANT ${mutant.name}: ${killed ? `caught (${failed.join(', ')})` : 'SURVIVED'}\n`);
  if (killed) caught += 1;
}

process.stdout.write(
  `\nverify-ssh-targets: suites ${String(SUITES.length - suitesRed)}/${String(SUITES.length)} green, ` +
    `mutants caught ${String(caught)}/${String(MUTANTS.length)}\n`,
);
process.exitCode = suitesRed === 0 && missing === 0 && caught === MUTANTS.length ? 0 : 1;
