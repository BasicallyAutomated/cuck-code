/**
 * verify-self-upgrade (ledger A3.22; DESIGN.md § … keeps running when AutoHUB doesn't › 1 and 3): the server
 * upgrades itself through the real deploy runner, in the middle of a session, without losing it.
 *
 * The test copy of the deployment is the engine (server/features/engine/engine.ts, the real agent runtime) in a
 * container, its journal and session store on a volume, and a worker on the machine running a long job for the
 * session. The runner deploys v2 while the session is writing its second note: compose replaces the container,
 * Docker's SIGTERM drains the engine (the turn pauses at the next step boundary with a checkpoint), and the v2
 * engine resumes the turn from its journal and reattaches to the worker's job by session and process id.
 *
 * Passes when: the deploy ends `deployed` on v2; each write ran exactly once (a and b on v1, c on v2); every tool
 * step succeeded in order with contiguous step indices (nothing lost or doubled); a drain checkpoint was taken on
 * v1; and the job's output, read back on v2, is whole (every line, nothing dropped, exit 0).
 * Mutants (each must fail): `journal-in-memory` (the journal dies with the old container) and `no-reattach` (the
 * new engine opens a fresh worker session). NEGATIVE CONTROL: the same upgrade with no drain (SIGTERM ends the
 * process at once) must lose the step in flight.
 *
 *   node scripts/verify/self-upgrade.ts [--json <file>] [--base-image cc-sandbox-node:24] [--no-mutants]
 *
 * DESTRUCTIVE: run it ONLY on the scratch VM (scripts/verify/lib/scratch.sh), never on the build host, the CI VM or a live site.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { Turn } from '@cuckcode/agent-runtime';
import type { JobView } from '../../deploy-runner/src/types.ts';
import { exec } from '../../deploy-runner/src/engine.ts';
import { deployRequest, hub, runnerChild, settled } from './lib/self-deploy-common.ts';
import { poll, waitFor, writeRunnerConfig } from './lib/self-deploy-fixture.ts';
import {
  buildServerImages,
  checkpoints,
  effects,
  makeServerSite,
  removeServerSite,
  storedTurn,
  versionOf,
  type ServerSwitches,
} from './lib/self-upgrade-fixture.ts';
import { JOB_LINES, NOTES } from './lib/self-upgrade-plan.ts';

const { values } = parseArgs({
  options: {
    json: { type: 'string' },
    'base-image': { type: 'string', default: 'cc-sandbox-node:24' },
    'no-mutants': { type: 'boolean', default: false },
  },
});

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

interface Leg {
  readonly ok: boolean;
  readonly lost: boolean;
  readonly evidence: string;
}

const AS_BUILT: ServerSwitches = { drain: 'on', journal: 'file', reattach: 'on' };

async function upgradeLeg(
  run: { id: string; scratch: string },
  repo: string,
  name: string,
  switches: ServerSwitches,
): Promise<Leg> {
  const site = await makeServerSite(run, repo, name, switches);
  let runnerKill: (() => Promise<void>) | null = null;
  try {
    const files = await writeRunnerConfig(site, { settleSeconds: 1 });
    // A cold engine compiles its sources at start: give the gate a minute rather than the fixture's 8 s.
    const config = JSON.parse(readFileSync(files.configPath, 'utf8')) as {
      targets: { health: { timeoutMs: number } }[];
    };
    for (const target of config.targets) target.health.timeoutMs = 60_000;
    writeFileSync(files.configPath, JSON.stringify(config));
    const runner = await runnerChild(files, 'none');
    runnerKill = () => runner.kill('SIGKILL');
    await fetch(`${site.url}/api/start`, { method: 'POST' });
    await waitFor(() => effects(site).some((e) => e.what === `write ${NOTES[1]}`), 60_000, 'the second write to start');
    const admitted = (await hub(files).call('POST', '/v1/jobs', deployRequest('v2'))) as JobView;
    const job = await settled(hub(files), admitted.id, 120_000);
    const turn = (
      await poll(
        () => Promise.resolve(storedTurn(site)),
        (t) => t !== null && t.status !== 'running',
        90_000,
      )
    ).value;
    const now = await versionOf(site.url);
    return judge(now, job, turn, effects(site), checkpoints(site), site.worker.output);
  } finally {
    await runnerKill?.();
    await removeServerSite(site);
  }
}

function judge(
  now: string | null,
  job: JobView,
  turn: Turn | null,
  done: { readonly version: string; readonly what: string }[],
  drains: string[],
  workerLog: readonly string[],
): Leg {
  const writes = done.filter((e) => e.what.startsWith('write '));
  const each = NOTES.map((note) => writes.filter((w) => w.what === `write ${note}`).map((w) => w.version));
  const writesOnce = each.every((versions) => versions.length === 1);
  const spread = each.map((versions, i) => `${NOTES[i] ?? '?'}@${versions.join('+') || 'never'}`).join(' ');
  const steps = turn?.steps ?? [];
  const tools = steps.flatMap((step) => (step.kind === 'tool' ? [step] : []));
  const allOk = tools.length === NOTES.length + 2 && tools.every((t) => t.outcome.ok);
  const contiguous = steps.every((step, i) => step.index === i);
  const order = tools.map((t) => t.call.id).join(',');
  const lostSteps = tools
    .filter((t) => !t.outcome.ok)
    .map((t) => `${t.call.name}(${t.outcome.ok ? '' : t.outcome.message})`);
  const read = tools.find((t) => t.call.name === 'read_worker_job');
  const output =
    read?.outcome.ok === true
      ? (read.outcome.value as { lines: string[]; dropped: number; exitCode: number | null; version: string })
      : null;
  const whole =
    output !== null &&
    output.lines.length === JOB_LINES &&
    output.lines.every((line, i) => line === `line-${String(i + 1)}`) &&
    output.dropped === 0 &&
    output.exitCode === 0 &&
    output.version === 'v2';
  const drained = drains.some((line) => line.startsWith('v1 ') && line.endsWith(':drain'));
  const upgradedMidTurn = each[0]?.[0] === 'v1' && each[1]?.[0] === 'v1' && each[2]?.[0] === 'v2';
  const connections = workerLog.filter((line) => line.includes('engine connected')).length;
  const ok =
    job.status === 'deployed' &&
    now === 'v2' &&
    turn?.status === 'done' &&
    writesOnce &&
    upgradedMidTurn &&
    allOk &&
    contiguous &&
    drained &&
    whole;
  return {
    ok,
    lost: turn?.status !== 'done' || lostSteps.length > 0,
    evidence: [
      `deploy ${job.status}${job.reason === null ? '' : ` (${job.reason})`}, serving ${String(now)}`,
      `turn ${turn?.status ?? 'never saved'} (${String(steps.length)} steps, indices ${contiguous ? 'contiguous' : 'NOT contiguous'})`,
      `writes ${spread}`,
      `tool calls ${order || 'none'}${lostSteps.length > 0 ? `; lost: ${lostSteps.join('; ')}` : ''}`,
      `drain checkpoint ${drained ? 'on v1' : 'none'}`,
      `worker job ${output === null ? `not read (${read === undefined ? 'no read step' : read.outcome.ok ? '' : read.outcome.message})` : `${String(output.lines.length)}/${String(JOB_LINES)} lines, dropped ${String(output.dropped)}, exit ${String(output.exitCode)}, read on ${output.version}`}; ${String(connections)} engine connection(s) to the worker`,
    ].join('; '),
  };
}

async function main(): Promise<number> {
  const id = `ccsu${String(process.pid)}${Math.random().toString(36).slice(2, 6)}`;
  const run = { id, scratch: mkdtempSync(path.join(tmpdir(), `${id}-`)) };
  const repo = `${id}/server`;
  const outcomes: { id: string; passed: boolean; evidence: string }[] = [];
  say(`verify-self-upgrade run ${id} (scratch ${run.scratch})`);
  try {
    await buildServerImages(run.scratch, repo, values['base-image'], `cc.verify=${id}`);
    say(`built ${repo}:{v1,v2} (the engine and the agent runtime) from ${values['base-image']}`);
    const attempt = async (name: string, switches: ServerSwitches): Promise<Leg> => {
      try {
        return await upgradeLeg(run, repo, name, switches);
      } catch (error) {
        return { ok: false, lost: true, evidence: `threw: ${error instanceof Error ? error.message : String(error)}` };
      }
    };
    say('\n▶ upgrade: v1 → v2 through the deploy runner mid-session; the session drains, resumes and reattaches');
    const built = await attempt('up', AS_BUILT);
    say(`  ${built.ok ? 'PASS' : 'FAIL'} ${built.evidence}`);
    outcomes.push({ id: 'upgrade', passed: built.ok, evidence: built.evidence });
    if (!values['no-mutants']) {
      for (const [mutant, site, switches] of [
        ['journal-in-memory', 'jmem', { ...AS_BUILT, journal: 'memory' }],
        ['no-reattach', 'noreat', { ...AS_BUILT, reattach: 'off' }],
      ] as const) {
        const result = await attempt(site, switches);
        say(`  mutant ${mutant}: ${result.ok ? 'NOT CAUGHT' : 'caught'}: ${result.evidence}`);
        outcomes.push({ id: `mutant:${mutant}`, passed: !result.ok, evidence: result.evidence });
      }
    }
    say('\n▶ negative control: the same upgrade with no drain (SIGTERM ends the old server at once)');
    const control = await attempt('nodrain', { ...AS_BUILT, drain: 'off' });
    say(
      `  ${control.lost ? "LOST THE TURN'S STEP (as expected)" : 'NOTHING LOST (the control is broken)'}: ${control.evidence}`,
    );
    outcomes.push({ id: 'negative-control', passed: control.lost && !control.ok, evidence: control.evidence });
  } finally {
    const refs = await exec(
      'docker',
      ['images', '--filter', `reference=${repo}*`, '--format', '{{.Repository}}:{{.Tag}}'],
      { timeoutMs: 60_000 },
    );
    const list = refs.output
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '' && !l.endsWith(':<none>'));
    if (list.length > 0) await exec('docker', ['rmi', '-f', ...list], { timeoutMs: 120_000 });
    rmSync(run.scratch, { recursive: true, force: true });
  }
  const failed = outcomes.filter((o) => !o.passed);
  say(
    `\n${String(outcomes.length - failed.length)}/${String(outcomes.length)} green${failed.length === 0 ? '' : `; failed: ${failed.map((o) => o.id).join(', ')}`}`,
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
