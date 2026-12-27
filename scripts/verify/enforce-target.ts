/**
 * The A3.9 kill proof, for the DISPOSABLE target only (the spare VM from its snapshot, or D.1; W2 plan § 5 risk 6): a job
 * that grows past its request dies alone, and its neighbour and this session survive.
 *
 *   CC_DISPOSABLE_TARGET=1 node scripts/verify/enforce-target.ts
 *
 * It refuses to run anywhere else: without CC_DISPOSABLE_TARGET=1, and on the build host or the CI VM whatever the variable says
 * (the build host's oomd killed the whole tmux server eight times; the CI VM is a passthrough VM whose rollback kills rq jobs).
 *
 * Checks (each prints PASS / FAIL):
 *   1. the probe reports memory `hard` (the target's user manager delegates memory);
 *   2. a grower capped at 256 MiB in its own scope is killed (signal or 137), while a neighbour started beside it in
 *      its own scope finishes normally, and this process is still here;
 *   3. negative control: the same grower with NO cap reaches its 512 MiB and exits 0 (the cap, not the program,
 *      stopped it in 2);
 *   4. freeze and thaw: a frozen scope makes no progress for 2 s, then finishes after the thaw.
 */
import { spawn } from 'node:child_process';
import os from 'node:os';
import { createEnforcer } from '../../packages/tool-host/src/node/enforce/index.ts';
import { rigs } from '../private-infra-rigs.ts';

const MIB = 1024 ** 2;
const host = os.hostname().toLowerCase();
const { RIG_LINUX_HOST, RIG_LINUX_VM, RIG_LINUX_WSL } = rigs();
const buildHosts = [RIG_LINUX_HOST, RIG_LINUX_VM, RIG_LINUX_WSL].map((name) => name.toLowerCase());
if (
  process.env['CC_DISPOSABLE_TARGET'] !== '1' ||
  buildHosts.some((name) => host === name || host.startsWith(`${name}.`))
) {
  process.stderr.write(`enforce-target: refusing on ${host}: this proof runs only on the disposable target.\n`);
  process.exit(2);
}

/** A process that allocates `mib` MiB a step at a time and touches every page, then exits 0. */
const grower = (mib: number): readonly string[] => [
  process.execPath,
  '-e',
  `const b=[];for(let i=0;i<${String(mib / 16)};i++){const x=Buffer.alloc(16*1024*1024,1);b.push(x);}console.log('grew',b.length*16)`,
];

function run(
  argv: readonly string[],
): Promise<{ readonly code: number | null; readonly signal: string | null; readonly out: string }> {
  return new Promise((resolve) => {
    const [file = 'false', ...args] = argv;
    const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.on('close', (code, signal) => {
      resolve({ code, signal, out });
    });
  });
}

let failures = 0;
const check = (ok: boolean, what: string): void => {
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${what}\n`);
  if (!ok) failures += 1;
};

const capped = await createEnforcer({ memoryBytes: 256 * MIB, cores: 1, pids: 256 });
check(capped.report.memory === 'hard', `memory is hard here (report ${JSON.stringify(capped.report)})`);

const neighbour = capped.wrap('neighbour', ['/bin/sh', '-c', 'sleep 3; echo neighbour-done']);
const grow = capped.wrap('grower', grower(512));
const [grown, beside] = await Promise.all([run(grow.argv), run(neighbour.argv)]);
check(grown.code !== 0, `the capped grower died (code ${String(grown.code)}, signal ${String(grown.signal)})`);
check(beside.code === 0 && beside.out.includes('neighbour-done'), 'its neighbour finished normally');
check(process.pid > 0, 'this session is still running');

const free = await createEnforcer(null);
const uncapped = await run(free.wrap('uncapped', grower(512)).argv);
check(
  uncapped.code === 0 && uncapped.out.includes('grew 512'),
  'negative control: uncapped, the grower reached 512 MiB',
);

const slow = capped.wrap('frozen', ['/bin/sh', '-c', 'for i in 1 2 3 4; do date +%s; sleep 0.5; done']);
const started = run(slow.argv);
await new Promise((resolve) => setTimeout(resolve, 300));
const froze = await capped.freeze(slow.unit, true);
await new Promise((resolve) => setTimeout(resolve, 2000));
const thawed = await capped.freeze(slow.unit, false);
const finished = await started;
const stamps = finished.out.trim().split('\n').map(Number);
const gap = stamps.length > 1 ? Math.max(...stamps.slice(1).map((s, i) => s - (stamps[i] ?? s))) : 0;
check(froze && thawed && finished.code === 0 && gap >= 2, `freeze held it ${String(gap)} s, thaw let it finish`);

process.stdout.write(`\nenforce-target: ${failures === 0 ? 'all checks passed' : `${String(failures)} failed`}\n`);
process.exitCode = failures === 0 ? 0 : 1;
