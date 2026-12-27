/**
 * One scenario of the Build Program proof: a fresh sample repo made by the "Build Program" starter (its step tool and
 * config), the sample's own ledger, checks and scripted lane agent on top, then the orchestrator run under the
 * heartbeat (or without it, for the negative control), with faults injected on cue.
 */
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { CONFIG_PATH } from '../../../server/features/workflows/templates/build-program/bp/config.ts';
import type {
  DispatchMachine,
  TimelineEvent,
} from '../../../server/features/workflows/templates/build-program/dispatch.ts';
import { heartbeat, processAlive } from '../../../server/features/workflows/templates/build-program/heartbeat.ts';
import { buildProgramStarter } from '../../../server/features/workflows/templates/build-program/starter.ts';
import type { Lease, Setup } from './orchestrator.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const INTEGRATION = 'integ-w1';

export const MACHINES: readonly DispatchMachine[] = [
  {
    id: 'host',
    slots: 2,
    caps: ['integration', 'git', 'node'],
    notes: ['the server host: holds the integration branch'],
    owner: null,
    quietLoad: null,
  },
  {
    id: 'scratch-vm',
    slots: 2,
    caps: ['git', 'node'],
    notes: ['the disposable VM; roll back to clean after destructive tests'],
    owner: null,
    quietLoad: null,
  },
];

export interface Scenario {
  readonly name: string;
  readonly dir: string;
  readonly root: string;
  readonly heartbeats: string[];
  readonly lease: () => Lease | null;
  readonly timeline: () => readonly (TimelineEvent & { readonly run: number })[];
  readonly git: (...args: string[]) => string;
}

/** What a scenario changes in the sample's config: the controls and mutants switch one rule off each. */
export interface ScenarioOptions {
  readonly softBarrier?: number;
  readonly earlyBase?: boolean;
}

const sampleConfig = (preflight: boolean, options: ScenarioOptions) => ({
  plan: 'PLAN.md',
  ledger: 'LEDGER.md',
  wave: 'W1',
  integration: INTEGRATION,
  base: 'main',
  moveBase: false,
  preflight,
  laneAgent: ['node', 'tools/lane-agent.js'],
  database: { template: 'db/template.db' },
  fragments: { dir: 'i18n/fragments', target: 'i18n', locales: ['en', 'es', 'pt'] },
  integratorOwned: ['LEDGER.md', 'i18n/*.json'],
  checks: [
    { id: 'unit', inputs: ['src/**', 'checks/unit.js'], argv: ['node', '--no-warnings', 'checks/unit.js'] },
    { id: 'budgets', inputs: ['src/**', 'budgets.json', 'checks/budgets.js'], argv: ['node', 'checks/budgets.js'] },
    { id: 'strings', inputs: ['src/**', 'i18n/**', 'checks/strings.js'], argv: ['node', 'checks/strings.js'] },
  ],
  mergeCheck: { kind: 'declared-inputs' },
  gate: { shards: ['unit', 'budgets', 'strings'] },
  linesPerLane: 1,
  // The working policy (A4g.14): the sample's three checks are all fast ones, so speed first checks what each change
  // touches at pre-flight and merge, and the gate runs them all once.
  testPolicy: 'speed-first',
  softBarrier: options.softBarrier ?? 2,
  nextWave: { wave: 'W2', integration: 'integ-w2', early: options.earlyBase ?? true },
  measureBeforeChange: true,
});

export function makeScenario(
  base: string,
  name: string,
  preflight: boolean,
  workerSsh: string,
  stamp: string,
  options: ScenarioOptions = {},
): Scenario {
  const dir = path.join(base, name);
  const root = path.join(dir, 'sample');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  // The starter's files first (the step tool, its config), then the sample's own on top.
  const starter = buildProgramStarter({
    plan: readFileSync(
      path.join(HERE, '..', '..', '..', 'tests', 'fixtures', 'build-program-sample', 'PLAN.md'),
      'utf8',
    ),
    repos: [{ name: 'sample', integration: INTEGRATION }],
    machines: MACHINES.map((machine) => ({
      id: machine.id,
      caps: machine.caps,
      slots: machine.slots,
      notes: machine.notes,
    })),
  });
  for (const file of starter.files) {
    mkdirSync(path.dirname(path.join(root, file.path)), { recursive: true });
    writeFileSync(path.join(root, file.path), file.content);
  }
  cpSync(path.join(HERE, '..', '..', '..', 'tests', 'fixtures', 'build-program-sample'), root, { recursive: true });
  // The sample's .js files are ES modules (kept out of the repo's own package graph: written here, not committed).
  writeFileSync(path.join(root, 'package.json'), '{ "type": "module", "private": true }\n');
  writeFileSync(path.join(root, CONFIG_PATH), `${JSON.stringify(sampleConfig(preflight, options), null, 2)}\n`);
  mkdirSync(path.join(root, 'db'), { recursive: true });
  const db = new DatabaseSync(path.join(root, 'db', 'template.db'));
  db.exec('create table meta (key text primary key, value text)');
  db.close();
  const git = (...args: string[]): string =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git(
    '-c',
    'user.name=Owner',
    '-c',
    'user.email=owner@localhost',
    'commit',
    '-q',
    '-m',
    'the sample, from the Build Program starter',
  );
  const setup: Setup = {
    hostId: 'host',
    hostRoot: root,
    integration: INTEGRATION,
    worker: { id: 'scratch-vm', ssh: workerSsh, home: `bp-cc92/${stamp}-${name}/home` },
    machines: MACHINES,
    args: {},
  };
  writeFileSync(path.join(dir, 'setup.json'), JSON.stringify(setup, null, 2));
  const leaseFile = path.join(dir, 'lease.json');
  return {
    name,
    dir,
    root,
    heartbeats: [],
    lease: () => (existsSync(leaseFile) ? (JSON.parse(readFileSync(leaseFile, 'utf8')) as Lease) : null),
    timeline: () =>
      existsSync(path.join(dir, 'timeline.jsonl'))
        ? readFileSync(path.join(dir, 'timeline.jsonl'), 'utf8')
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => JSON.parse(line) as TimelineEvent & { run: number })
        : [],
    git,
  };
}

const children = new Set<number>();

export function startOrchestrator(scenario: Scenario, env: NodeJS.ProcessEnv = {}): number {
  const runNo = (scenario.lease()?.runs ?? 0) + 1;
  const log = path.join(scenario.dir, `orchestrator-${String(runNo)}.log`);
  writeFileSync(log, '');
  const child = spawn(process.execPath, [path.join(HERE, 'orchestrator.ts'), scenario.dir, String(runNo)], {
    detached: true,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const pid = child.pid ?? -1;
  children.add(pid);
  // The launcher takes the lease for the child at once, so a heartbeat in between never starts a second one.
  const lease: Lease = { status: 'running', pid, beatAt: Date.now(), runs: runNo, error: null, result: null };
  writeFileSync(path.join(scenario.dir, 'lease.json'), JSON.stringify(lease));
  const write = (chunk: Buffer): void => {
    writeFileSync(log, chunk, { flag: 'a' });
  };
  child.stdout.on('data', write);
  child.stderr.on('data', write);
  child.on('exit', () => children.delete(pid));
  return pid;
}

/** Kills a whole orchestrator: its process group (the steps it started die with it, as in a session death). */
export function killOrchestrator(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // already gone
  }
}

export function stopAll(): void {
  for (const pid of children) killOrchestrator(pid);
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs the heartbeat every 400 ms until the program is done or `ms` pass; `on: false` runs no heartbeat at all. */
export async function supervise(scenario: Scenario, on: boolean, ms: number): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (scenario.lease()?.status === 'done') return;
    if (on)
      await heartbeat(
        {
          read: () => {
            const lease = scenario.lease();
            return Promise.resolve(
              lease === null
                ? { status: 'none', pid: null, beatAt: null, error: null, runs: 0 }
                : { status: lease.status, pid: lease.pid, beatAt: lease.beatAt, error: lease.error, runs: lease.runs },
            );
          },
          alive: processAlive,
          outageOver: () => Promise.resolve(!existsSync(path.join(scenario.dir, 'outage'))),
          resume: () => {
            startOrchestrator(scenario);
            return sleep(600);
          },
          flag: (why, detail) => {
            scenario.heartbeats.push(`flag ${why}: ${detail}`);
            return Promise.resolve();
          },
          report: (line) => scenario.heartbeats.push(line),
          now: () => Date.now(),
        },
        { staleMs: 5000, maxResumes: 6 },
      );
    await sleep(400);
  }
}

export async function waitFor(what: string, ms: number, test: () => boolean): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (test()) return;
    await sleep(150);
  }
  throw new Error(`timed out waiting for ${what}`);
}
