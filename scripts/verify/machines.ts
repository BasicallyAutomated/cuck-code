/**
 * verify-machines (ledger A3.2, A3.3, with A3.1's pairing, A3.5's sync and collect, A3.6's placement, A3.7's panel API and A3.9's lease limits beside them): the machine
 * claims, run as the suites that hold them, then source MUTANTS — each a machines module wrong in one specific way —
 * every one of which must make those suites fail, or the suites prove nothing.
 *
 *   node scripts/verify/machines.ts       (through `heavy --mem 8`; it rewrites files under server/features/machines
 *                                          for a moment and restores them, so never run two at once in one tree)
 *
 * | Claim | Where | Mutants |
 * | --- | --- | --- |
 * | the resolver (pure): off means nothing, a DENY wins, the hub host stops at sandbox (the rule tables are always empty in the local app, L.11) | tests/unit/machines/rules.test.ts | 8 resolver mutants in the test; here: deny ignored, hub cap removed, off ignored |
 * | a lease above the machine's ceiling is refused | machines.test.ts, panel.test.ts | the lease ignores the level |
 * | every call on a lease is audited before it is sent | machines.test.ts | calls sent unaudited |
 * | the kill switch stops a running command on the worker | machines.test.ts | ending a lease leaves its session open |
 * | a pairing code works once; a forged signature is refused | machines.test.ts | a used code still claims; any signature passes |
 * | revoke closes the live socket | machines.test.ts | revoke leaves the socket open |
| a Sandbox lease is placed in the worker's runner, a Direct one beside it; no sandboxes means refused, never direct | placement.test.ts, cli worker/sandbox.test.ts, runner worker-mode.test.ts | a sandbox lease runs directly, no-sandboxes check removed, the worker ignores the placement, a folder outside the layout mounted |
 * | the panel API (the one person): a pairing code is never replayed; the ceiling moves and a lower one ends what it no longer allows; leases end through the API; revoke leaves the list | panel.test.ts | lowering the ceiling ends nothing, a lease ended through the API stays open, revoked machines listed, the code replayed |
 * | sync and collect: a lease's folder cloned from a branch, its commits collected through the git service by a commit's rules; a transfer answers its own token once; no planted symlink is followed | sync.test.ts, conformance/worker-transfer.test.ts, node/transfer-file.test.ts | protected branch collected, a rewrite collected, the compare-and-swap dropped, the message rule dropped, the secret scan dropped, a clone over a repository, a dropped download started over, any token, a finished transfer still answers, anyone syncs, a symlinked folder followed |
 * | a lease's request reaches the worker's host (A3.9): Direct commands run inside it (prlimit, or the scope's memory.max where memory is hard), Full is never capped, Sandbox gets the largest profile within it, malformed limits refuse the session | placement.test.ts, cli worker/limits.test.ts, tests/unit/machines/limits.test.ts (+ the Rust worker's side test and the Job Object test on the windows shard) | the hub sends no limits, the wire drops them, Full capped, the worker ignores them, malformed limits run, a bigger profile, no profile fits runs the default |
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from '../lib/paths.ts';

const SUITES = [
  ['unit', 'tests/unit/machines/rules.test.ts', 'tests/unit/machines/limits.test.ts'],
  [
    'server',
    'server/features/machines/machines.test.ts',
    'server/features/machines/placement.test.ts',
    'server/features/machines/sync.test.ts',
    'server/features/machines/panel.test.ts',
  ],
  [
    'node',
    'packages/cli/src/worker/sandbox.test.ts',
    'packages/cli/src/worker/limits.test.ts',
    'runner/src/worker-mode/worker-mode.test.ts',
    'packages/tool-host/conformance/worker-transfer.test.ts',
    'packages/tool-host/src/node/transfer-file.test.ts',
  ],
] as const;

const M = 'server/features/machines';
const MUTANTS: readonly { readonly name: string; readonly file: string; readonly from: string; readonly to: string }[] =
  [
    { name: 'deny ignored', file: `${M}/rules.ts`, from: "if (rule.effect !== 'deny') continue;", to: 'continue;' },
    {
      name: 'hub cap removed',
      file: `${M}/rules.ts`,
      from: 'if (machine.isHubHost && RANK[held] > RANK.sandbox)',
      to: 'if (false)',
    },
    {
      name: 'off ignored',
      file: `${M}/rules.ts`,
      from: "if (!machine.workerEnabled) return { level: 'none', reason: 'off' };",
      to: '',
    },
    {
      name: 'the lease ignores the level',
      file: `${M}/service.ts`,
      from: 'if (!atLeast(resolution.level, request.level))',
      to: 'if (resolution.level === ("never" as string))',
    },
    {
      name: 'calls sent unaudited',
      file: `${M}/leases.ts`,
      from: '    async call(call, context) {\n      let auditId: string;',
      to: "    async call(call, context) {\n      if (call.tool !== '') return session.call(call, context);\n      let auditId: string;",
    },
    {
      name: 'ending a lease leaves its session open',
      file: `${M}/service.ts`,
      from: "live?.session.end(reason === 'done' ? 'done' : 'revoked');",
      to: 'void live;',
    },
    {
      name: 'a used code still claims',
      file: `${M}/pairing.ts`,
      from: "      .where('code_hash', '=', hashCode(answer.code))\n      .where('used_at', 'is', null)",
      to: "      .where('code_hash', '=', hashCode(answer.code))",
    },
    {
      name: 'any signature passes',
      file: `${M}/pairing.ts`,
      from: 'if (!(await verifySignature(machine.publicKey, payload, answer.signature)))',
      to: 'if (machine.publicKey === null && !(await verifySignature(machine.publicKey, payload, answer.signature)))',
    },
    {
      name: 'revoke leaves the socket open',
      file: `${M}/service.ts`,
      from: "    await logEvent(this.#db, machineId, actor.userId, 'machine.revoked');\n    this.#links.get(machineId)?.close();",
      to: "    await logEvent(this.#db, machineId, actor.userId, 'machine.revoked');",
    },
    // Placement on workers (A3.6).
    {
      name: 'a sandbox lease runs directly',
      file: `${M}/service.ts`,
      from: "const placement = request.level === 'sandbox' ? 'sandbox' : 'direct';",
      to: "const placement = request.level === ('never' as string) ? 'sandbox' : 'direct';",
    },
    {
      name: 'a sandbox lease on a machine with no sandboxes',
      file: `${M}/service.ts`,
      from: "if (placement === 'sandbox' && !(await this.machine(request.machineId)).sandboxes)",
      to: 'if (placement === ("never" as string))',
    },
    {
      name: 'the worker ignores the placement',
      file: 'packages/cli/src/worker/command.ts',
      from: "if (open.placement === 'sandbox') {",
      to: "if (open.placement === ('never' as string)) {",
    },
    {
      name: 'a folder outside the runner’s layout is mounted',
      file: 'runner/src/worker-mode/index.ts',
      from: "if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) refuse();",
      to: "if (relative === '') return { scope: 'server', ownerId: SERVER_OWNER, projectId: 'x' };",
    },
    // The panel API (A3.7) in the local app (the one person): the ceiling, the leases, revoke.
    {
      name: 'lowering the ceiling ends nothing',
      file: `${M}/service.ts`,
      from: 'if (rank(ceiling) < rank(machine.ceiling)) await this.#endLeasesOverLevel(machineId, actor.userId);',
      to: 'void rank;',
    },
    {
      name: 'a lease ended through the API stays open',
      file: `${M}/panel.ts`,
      from: "await answering(() => this.#service.endLease(lease.id, actor, 'killed'));",
      to: 'void lease;',
    },
    {
      name: 'the list shows revoked machines',
      file: `${M}/panel.ts`,
      from: 'if (machine.revokedAt !== null) continue;',
      to: '',
    },
    {
      name: 'a pairing code is replayed under its Idempotency-Key',
      file: `${M}/module.ts`,
      from: 'idempotent: false,',
      to: 'idempotent: true,',
    },
    // Sync and collect (A3.5): the git service's collect rules, the transfers, the worker's clone, the files.
    {
      name: 'a collect into a protected branch',
      file: 'server/features/git/service.ts',
      from: '    this.#checkBranch(request.branch);\n    return collectBundle(',
      to: '    return collectBundle(',
    },
    {
      name: 'a rewrite is collected',
      file: 'server/features/git/collect.ts',
      from: 'if (forward.code !== 0)',
      to: 'if (forward.code === -1)',
    },
    {
      name: 'the branch moves without its compare-and-swap',
      file: 'server/features/git/collect.ts',
      from: '      incoming,\n      request.expected,\n    ]);',
      to: '      incoming,\n    ]);',
    },
    {
      name: 'a collected commit skips the message rule',
      file: 'server/features/git/collect.ts',
      from: 'if (!CONVENTIONAL_HEADER.test(header))',
      to: 'if (header === "never")',
    },
    {
      name: 'a collected commit skips the secret scan',
      file: 'server/features/git/collect.ts',
      from: 'const findings = await secretsIn(ops, commit);',
      to: 'const findings = commit === "" ? await secretsIn(ops, commit) : [];',
    },
    {
      name: 'a clone goes over a repository',
      file: 'packages/cli/src/worker/sync.ts',
      from: "if (await hasRepo(folder)) throw new Error(say('worker.syncHasRepo'));",
      to: 'void hasRepo;',
    },
    {
      name: 'a dropped download starts over',
      file: 'packages/cli/src/worker/sync.ts',
      from: '...(received > 0 ? { range: `bytes=${String(received)}-` } : {}),',
      to: '',
    },
    {
      name: 'a transfer takes any token',
      file: `${M}/sync.ts`,
      from: 'if (!timingSafeEqual(presented, transfer.tokenHash)) return null;',
      to: 'void presented;',
    },
    {
      name: 'a finished transfer still answers',
      file: `${M}/sync.ts`,
      from: '    this.#transfers.delete(transfer.id);\n',
      to: '',
    },
    {
      name: 'anyone syncs through a lease',
      file: `${M}/sync.ts`,
      from: 'if (live.lease.userId !== actor.userId)',
      to: 'if (live.lease.userId === "never")',
    },
    {
      name: 'a symlinked folder is followed',
      file: 'packages/tool-host/src/node/transfer-file.ts',
      from: 'if (stat.isSymbolicLink() || !stat.isDirectory())',
      to: 'if (!stat.isDirectory() && !stat.isSymbolicLink())',
    },
    // A lease's limits on the worker (A3.9).
    {
      name: 'the hub sends no limits',
      file: `${M}/service.ts`,
      from: '...(limits === undefined ? {} : { limits }),\n        client:',
      to: 'client:',
    },
    {
      name: 'the wire drops the limits',
      file: 'packages/tool-host/src/wire/worker-hub.ts',
      from: '...(limits === undefined ? {} : { limits }),',
      to: '',
    },
    {
      name: 'a Full lease is capped',
      file: `${M}/leases.ts`,
      from: "return level === 'full' ? undefined : request;",
      to: 'return request;',
    },
    {
      name: 'the worker ignores the limits',
      file: 'packages/cli/src/worker/command.ts',
      from: 'enforce: { limits, ',
      to: 'enforce: { limits: null, ',
    },
    {
      name: 'malformed limits run',
      file: 'packages/cli/src/worker/command.ts',
      from: "if (limits === 'invalid') throw new Error(say('worker.limitsRefused'));",
      to: '',
    },
    {
      name: 'a sandbox gets a profile bigger than its request',
      file: 'runner/src/worker-mode/index.ts',
      from: 'if (profile.memoryBytes > request.memoryBytes || profile.cpus > request.cores) continue;',
      to: 'if (profile.cpus > request.cores) continue;',
    },
    {
      name: 'no profile fits, the default runs',
      file: 'packages/cli/src/worker/command.ts',
      from: "if (profile === null) throw new Error(say('worker.noProfileFits'));",
      to: '',
    },
  ];

function run(project: string, files: readonly string[], quiet: boolean): boolean {
  const result = spawnSync('pnpm', ['exec', 'vitest', 'run', '--project', project, ...files], {
    cwd: REPO_ROOT,
    stdio: quiet ? 'pipe' : 'inherit',
    encoding: 'utf8',
  });
  return result.status === 0;
}

let suitesRed = 0;
let missing = 0;
for (const [project, ...files] of SUITES) {
  process.stdout.write(`\n━━ verify-machines: ${project} ${files.join(' ')}\n`);
  if (!run(project, files, false)) suitesRed += 1;
}

let caught = 0;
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
  `\nverify-machines: suites ${String(SUITES.length - suitesRed)}/${String(SUITES.length)} green, ` +
    `mutants caught ${String(caught)}/${String(MUTANTS.length)}\n`,
);
process.exitCode = suitesRed === 0 && missing === 0 && caught === MUTANTS.length ? 0 : 1;
