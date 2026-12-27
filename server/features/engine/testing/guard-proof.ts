/**
 * The A2b.17 proof, for the DISPOSABLE target only (the scratch VM, `scratch-vm`: 6 GB, no swap; never the build host, the CI VM or a live
 * host): the engine protects itself.
 *
 *   ./bundle-guard-proof.ts builds launch.mjs, guard-child.mjs and guard-proof.mjs into one folder; copied there:
 *   CC_DISPOSABLE_TARGET=1 node guard-proof.mjs
 *
 * The "16 GB VM" is scaled to the target: a stand-in that allocates 2.5 GiB (every page touched), larger than the
 * engine's own 1.5 GiB cap, so it can only boot if it is NOT charged to the engine's group.
 *
 *   1. capped: the engine started by its launcher is held by a 1.5 GiB group with no swap, and says so;
 *   2. an agent boots the VM and a dev server (run_command background): each in a group of its own, outside the
 *      engine's; the VM holds its 2.5 GiB there, the dev server answers, the engine's group stays under its cap
 *      with no OOM kill, and the engine lives;
 *   3. mutant — the child placed in the engine's group (GUARD_LONG_LIVED=off): the VM lands in the engine's group,
 *      which hits its cap (an OOM kill there): check 2 fails;
 *   4. agents piling up (14 × 150 MiB for 8 s, in a 1 GiB engine): new ones wait with a reason, all 14 finish, none
 *      dies, the group stays under its cap with no OOM kill;
 *   5. mutant — admission ignoring pressure (GUARD_ADMISSION=blind): the same pile-up gets the engine killed
 *      (or an OOM kill in its group): check 4 fails;
 *   6. uncapped negative control: the engine started WITHOUT its launcher (in the login session's group, no cap)
 *      reports `not_capped` and warns.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rig } from '../../../../scripts/private-infra-rigs.ts';

const host = os.hostname().toLowerCase();
const scratch = rig('RIG_SCRATCH').toLowerCase();
if (process.env['CC_DISPOSABLE_TARGET'] !== '1' || host !== scratch) {
  process.stderr.write(`guard-proof: refusing on ${host}: this proof runs only on the disposable target ${scratch}.\n`);
  process.exit(2);
}

const HERE = import.meta.dirname;
const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

interface Outcome {
  readonly code: number | null;
  readonly stderr: string;
  readonly result: Record<string, unknown> | null;
}

function engine(scenario: 'vm' | 'pile', capMib: number | null, env: Record<string, string>): Promise<Outcome> {
  const dir = mkdtempSync(path.join(os.tmpdir(), `guard-${scenario}-`));
  const child = [process.execPath, '--expose-gc', path.join(HERE, 'guard-child.mjs'), scenario, dir];
  const argv =
    capMib === null
      ? child
      : [
          process.execPath,
          path.join(HERE, 'launch.mjs'),
          '--memory',
          `${String(capMib)}M`,
          '--require',
          '--',
          ...child,
        ];
  return new Promise((resolve) => {
    const [file = 'node', ...args] = argv;
    const proc = spawn(file, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const timer = setTimeout(() => proc.kill('SIGKILL'), 240_000);
    proc.on('close', (code, signal) => {
      clearTimeout(timer);
      let result: Record<string, unknown> | null;
      try {
        result = JSON.parse(readFileSync(path.join(dir, 'result.json'), 'utf8')) as Record<string, unknown>;
      } catch {
        result = null;
      }
      resolve({ code: code ?? (signal === 'SIGKILL' ? 137 : 143), stderr, result });
    });
  });
}

let failures = 0;
const check = (ok: boolean, what: string, detail: unknown): boolean => {
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${what}\n      ${JSON.stringify(detail)}\n`);
  if (!ok) failures += 1;
  return ok;
};

interface Usage {
  readonly usedBytes: number;
  readonly currentBytes: number;
  readonly peakBytes: number | null;
  readonly oomKills: number;
}
interface Group {
  readonly path: string | null;
  readonly maxBytes: number | null;
  readonly capped: boolean;
  readonly swapCapped: boolean;
  readonly problem: string | null;
}
const usageOf = (outcome: Outcome, key: string): Usage | null => (outcome.result?.[key] as Usage | null) ?? null;
const groupOf = (outcome: Outcome): Group | null => (outcome.result?.['group'] as Group | null) ?? null;
const inside = (child: string | null, parent: string | null): boolean =>
  child !== null && parent !== null && (child === parent || child.startsWith(`${parent}/`));

/** Check 2's property: the VM booted in a group of its own, the dev server answered, the engine held. */
function vmHeld(outcome: Outcome): { ok: boolean; detail: unknown } {
  const vm = outcome.result?.['vm'] as { data?: string; state?: string } | undefined;
  const engineGroup = groupOf(outcome)?.path ?? null;
  const vmGroup = (outcome.result?.['vmGroup'] as string | null | undefined) ?? null;
  const devGroup = (outcome.result?.['devGroup'] as string | null | undefined) ?? null;
  const engineUse = usageOf(outcome, 'engineUsage');
  const vmUse = usageOf(outcome, 'vmUsage');
  const cap = groupOf(outcome)?.maxBytes ?? 0;
  const detail = {
    exit: outcome.code,
    engineGroup,
    vmGroup,
    devGroup,
    vmState: vm?.state,
    vmBooted: vm?.data?.includes('booted') ?? false,
    vmMiB: vmUse === null ? null : Math.round(vmUse.currentBytes / MIB),
    engineCapMiB: Math.round(cap / MIB),
    enginePeakMiB: engineUse?.peakBytes == null ? null : Math.round(engineUse.peakBytes / MIB),
    engineOomKills: engineUse?.oomKills ?? null,
    devAnswer: outcome.result?.['devAnswer'],
  };
  const ok =
    outcome.code === 0 &&
    detail.vmBooted &&
    vmGroup !== null &&
    !inside(vmGroup, engineGroup) &&
    devGroup !== null &&
    !inside(devGroup, engineGroup) &&
    (vmUse?.currentBytes ?? 0) >= (VM_MIB - 64) * MIB &&
    detail.devAnswer === 'dev ok' &&
    engineUse !== null &&
    engineUse.oomKills === 0 &&
    (engineUse.peakBytes ?? engineUse.currentBytes) < cap;
  return { ok, detail };
}

/** Check 4's property: every agent finished, some waited, none died, the group held. */
function pileHeld(outcome: Outcome): { ok: boolean; detail: unknown } {
  const turns = (outcome.result?.['turns'] as string[] | undefined) ?? [];
  const engineUse = usageOf(outcome, 'engineUsage');
  const cap = groupOf(outcome)?.maxBytes ?? 0;
  const detail = {
    exit: outcome.code,
    turns: turns.length,
    done: turns.filter((status) => status === 'done').length,
    waits: outcome.result?.['waits'],
    waitKinds: outcome.result?.['waitKinds'],
    peakRunning: outcome.result?.['peakRunning'],
    capMiB: Math.round(cap / MIB),
    peakMiB: engineUse?.peakBytes == null ? null : Math.round(engineUse.peakBytes / MIB),
    oomKills: engineUse?.oomKills ?? null,
  };
  const ok =
    outcome.code === 0 &&
    turns.length === AGENTS &&
    detail.done === AGENTS &&
    Number(outcome.result?.['waits'] ?? 0) > 0 &&
    engineUse !== null &&
    engineUse.oomKills === 0 &&
    (engineUse.peakBytes ?? engineUse.currentBytes) < cap;
  return { ok, detail };
}

const VM_MIB = 2560;
const AGENTS = 14;
const vmEnv = { GUARD_VM_MIB: String(VM_MIB), CUCK_LONG_LIVED_MEMORY: '3G' };

const capped = await engine('vm', 1536, vmEnv);
const group = groupOf(capped);
check(
  group !== null && group.capped && group.swapCapped && group.problem === null && group.maxBytes === 1536 * MIB,
  '1. the engine is held by its own 1.5 GiB group with no swap, and reports it',
  group,
);
const held = vmHeld(capped);
check(
  held.ok,
  '2. the VM (2.5 GiB) and the dev server run in groups of their own; the engine stays under its cap',
  held.detail,
);

const mutantVm = vmHeld(await engine('vm', 1536, { ...vmEnv, GUARD_LONG_LIVED: 'off' }));
check(!mutantVm.ok, '3. mutant caught: the child placed in the engine’s group fails check 2', mutantVm.detail);

const pile = pileHeld(await engine('pile', 1024, {}));
check(
  pile.ok,
  `4. ${String(AGENTS)} agents pile up: new ones wait with a reason, all finish, none dies, the group holds`,
  pile.detail,
);

const mutantPile = pileHeld(await engine('pile', 1024, { GUARD_ADMISSION: 'blind' }));
check(!mutantPile.ok, '5. mutant caught: admission ignoring pressure fails check 4', mutantPile.detail);

const uncapped = await engine('pile', null, { GUARD_AGENTS: '2', GUARD_HOLD_MS: '200' });
const loose = groupOf(uncapped);
check(
  loose !== null &&
    !loose.capped &&
    loose.problem === 'not_capped' &&
    uncapped.stderr.includes('not in a capped memory group'),
  '6. uncapped negative control: without its launcher the engine reports not_capped and warns',
  { group: loose, warned: uncapped.stderr.trim().split('\n')[0] ?? '' },
);

process.stdout.write(`\n${failures === 0 ? 'ALL PASS' : `${String(failures)} FAILED`} (GiB=${String(GIB)})\n`);
process.exit(failures === 0 ? 0 : 1);
