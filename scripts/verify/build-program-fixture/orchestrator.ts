/**
 * The Build Program proof's ORCHESTRATOR: one process that runs the shipped workflow script through the real
 * deterministic runner (@cuckcode/agent-runtime/workflows), each pass in a child Node process (the host a sandbox
 * would be in the server), each `verify()` step a job the template's dispatcher places on the server host or the
 * worker. It holds a lease (`lease.json`, a beat every 300 ms) the heartbeat reads; it may be SIGKILLed anywhere.
 *
 *   node scripts/verify/build-program-fixture/orchestrator.ts <run dir> <run number>
 *
 * `<run dir>/setup.json` names the machines and the workflow's args; `<run dir>/outage`, while it exists, fails every
 * job about to start (an injected outage); `timeline.jsonl` gets every queued/started/finished event, by run.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { memoryStepCache, runWorkflow, type WorkflowCodeHost } from '@cuckcode/agent-runtime/workflows';
import {
  BUILD_PROGRAM_DISPATCH,
  createDispatcher,
  type DispatchMachine,
  type DispatchPolicy,
} from '../../../server/features/workflows/templates/build-program/dispatch.ts';
import { processAlive } from '../../../server/features/workflows/templates/build-program/heartbeat.ts';
import { BUILD_PROGRAM_SOURCE } from '../../../server/features/workflows/templates/build-program/script.ts';
import { machineExec, type WorkerSpec } from './machines.ts';

export interface Setup {
  readonly hostId: string;
  readonly hostRoot: string;
  readonly integration: string;
  readonly worker: WorkerSpec | null;
  readonly machines: readonly DispatchMachine[];
  readonly policy?: DispatchPolicy;
  readonly args: Readonly<Record<string, unknown>>;
}

export interface Lease {
  readonly status: 'running' | 'done' | 'failed';
  readonly pid: number;
  readonly beatAt: number;
  readonly runs: number;
  readonly error: string | null;
  readonly result: unknown;
}

const runDir = process.argv[2] ?? '';
const runNo = Number(process.argv[3] ?? '1');
const setup = JSON.parse(readFileSync(path.join(runDir, 'setup.json'), 'utf8')) as Setup;
const leaseFile = path.join(runDir, 'lease.json');
const previous = existsSync(leaseFile) ? (JSON.parse(readFileSync(leaseFile, 'utf8')) as Lease) : null;
// One orchestrator per program: a live one holding the lease (not this process) means this one stops at once.
if (previous !== null && previous.status === 'running' && previous.pid !== process.pid && processAlive(previous.pid)) {
  process.stderr.write(`another orchestrator (${String(previous.pid)}) holds the program\n`);
  process.exit(3);
}
const writeLease = (lease: Lease): void => {
  writeFileSync(`${leaseFile}.tmp`, JSON.stringify(lease));
  renameSync(`${leaseFile}.tmp`, leaseFile);
};
let lease: Lease = { status: 'running', pid: process.pid, beatAt: Date.now(), runs: runNo, error: null, result: null };
writeLease(lease);
const beat = setInterval(() => {
  lease = { ...lease, beatAt: Date.now() };
  writeLease(lease);
}, 300);

const affinityFile = path.join(runDir, 'affinity.json');
const affinity: Record<string, string> = existsSync(affinityFile)
  ? (JSON.parse(readFileSync(affinityFile, 'utf8')) as Record<string, string>)
  : {};
const timeline = path.join(runDir, 'timeline.jsonl');
// The program's own copy of its job history (what its `measure` step reads), beside its state in the git dir.
const programTimeline = path.join(setup.hostRoot, '.git', 'build-program', 'timeline.jsonl');
mkdirSync(path.dirname(programTimeline), { recursive: true });
const exec = machineExec(setup.hostId, setup.hostRoot, setup.integration, setup.worker, path.join(runDir, 'ssh-%C'));
const dispatcher = createDispatcher(setup.machines, setup.policy ?? BUILD_PROGRAM_DISPATCH, {
  exec,
  now: () => Date.now(),
  affinity: {
    get: (lane) => affinity[lane],
    set: (lane, machine) => {
      affinity[lane] = machine;
      writeFileSync(affinityFile, JSON.stringify(affinity));
    },
  },
  beforeStart: () => {
    if (existsSync(path.join(runDir, 'outage'))) throw new Error('outage: the model provider answered 529 overloaded');
  },
  record: (event) => {
    const line = `${JSON.stringify({ ...event, run: runNo })}\n`;
    appendFileSync(timeline, line);
    appendFileSync(programTimeline, line);
  },
});

/** A pass in a child Node process: what a sandbox exec is to the server (the runner accepts it here only). */
const code: WorkflowCodeHost = {
  kind: 'local-process',
  run: (argv, signal) =>
    new Promise((resolve, reject) => {
      const [command, ...rest] = argv;
      if (command !== 'node') {
        reject(new Error(`a pass runs node, not ${String(command)}`));
        return;
      }
      const child = spawn(process.execPath, rest, { signal, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
      child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
      child.on('error', reject);
      child.on('close', (exitCode) => {
        resolve({ stdout, stderr, exitCode: exitCode ?? -1 });
      });
    }),
};

const laneOf = (argv: readonly string[]): string | null => {
  const step = argv[2] ?? '';
  return ['open', 'work', 'check', 'fix'].includes(step) ? (argv[3] ?? null) : null;
};

const run = await runWorkflow(
  {
    code,
    cache: memoryStepCache(),
    agent: () => Promise.reject(new Error('the Build Program has no agent steps of its own')),
    verify: async (need) => {
      const key = [...need.path.map((segment) => `${segment.id}#${String(segment.round)}`), need.id].join('/');
      const result = await dispatcher.run({ key, stepId: need.id, lane: laneOf(need.command), argv: need.command });
      return { ok: result.exitCode === 0, exitCode: result.exitCode, output: result.output.slice(-20_000) };
    },
    ask: () => Promise.resolve(null),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    output: (need) => {
      appendFileSync(
        path.join(runDir, 'outputs.jsonl'),
        `${JSON.stringify({ name: need.name, value: need.value, run: runNo })}\n`,
      );
      return Promise.resolve({ outputId: `${String(runNo)}:${need.name}`, started: 0 });
    },
  },
  {
    scope: 'build-program',
    script: BUILD_PROGRAM_SOURCE,
    args: setup.args,
    now: Date.now(),
    seed: 13,
    signal: new AbortController().signal,
    acceptCodeHost: (host) => host.kind === 'local-process',
    concurrency: 16,
    declared: { calls: [], outputs: ['wave'] },
  },
);
clearInterval(beat);
writeLease({
  ...lease,
  beatAt: Date.now(),
  status: run.status === 'done' ? 'done' : 'failed',
  error: run.error ?? run.refusal?.detail ?? (run.status === 'done' ? null : run.status),
  result: run.result,
});
process.exit(run.status === 'done' ? 0 : 1);
