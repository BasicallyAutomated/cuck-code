/**
 * Fake role hosts for the runs tests: each role's command is a script of what its process does (output lines, when
 * it exits, with what code), driven by a manual step clock, so start order, readiness, addresses, artifacts and the
 * teardown are observed exactly. Every host records what was opened, spawned, killed and closed.
 */
import type { RunRoleSpec, StartRunRequest } from '../../../src/api/contract/runs.ts';
import { RunOrchestrator, type OrchestratorDeps } from '../../../server/features/runs/orchestrator.ts';
import { newRunRecord, type RunRecord } from '../../../server/features/runs/record.ts';
import type { RoleHost, RoleHostProvider, RoleOpen } from '../../../server/features/runs/types.ts';

export interface Behaviour {
  /** Output lines, each printed after this many reads. */
  readonly lines?: readonly { readonly after: number; readonly text: string }[];
  /** Exits after this many reads (never, when absent). */
  readonly exitAfter?: number;
  readonly exitCode?: number;
  /** A readiness probe passes after this many probes. */
  readonly readyAfterProbes?: number;
  readonly files?: Readonly<Record<string, string>>;
  readonly placement?: RoleHost['placement'];
  readonly unit?: string;
  readonly lanHost?: string | null;
}

export interface Ledger {
  readonly log: string[];
  readonly spawnedEnv: Map<string, Readonly<Record<string, string>>>;
  readonly open: Set<string>;
  readonly running: Set<string>;
  finished: number;
}

export function fakeHosts(behaviours: Readonly<Record<string, Behaviour>>): {
  provider: RoleHostProvider;
  ledger: Ledger;
} {
  const ledger: Ledger = { log: [], spawnedEnv: new Map(), open: new Set(), running: new Set(), finished: 0 };
  const provider: RoleHostProvider = {
    open(request: RoleOpen): Promise<RoleHost> {
      const name = request.role.name;
      const b = behaviours[name] ?? {};
      ledger.open.add(name);
      ledger.log.push(`open ${name}`);
      let reads = 0;
      let probes = 0;
      let state: 'running' | 'exited' | 'killed' = 'running';
      let output = '';
      return Promise.resolve({
        placement: b.placement ?? (request.role.machineId === null ? 'hub-sandbox' : 'worker-direct'),
        machineId: request.role.machineId,
        machineName: request.role.machineId ?? 'server host',
        unit:
          b.unit ?? (request.role.machineId === null ? `hub:${request.runId}` : `machine:${request.role.machineId}`),
        lanHost: b.lanHost ?? null,
        spawn(_command, env) {
          ledger.spawnedEnv.set(name, env);
          ledger.running.add(name);
          ledger.log.push(`spawn ${name}`);
          return Promise.resolve(`proc-${name}`);
        },
        read(_procId, offset) {
          if (state === 'running') {
            reads += 1;
            for (const line of b.lines ?? []) if (line.after === reads) output += `${line.text}\n`;
            if (b.exitAfter !== undefined && reads >= b.exitAfter) {
              state = 'exited';
              ledger.running.delete(name);
            }
          }
          return Promise.resolve({
            data: output.slice(offset),
            nextOffset: output.length,
            state,
            exitCode: state === 'exited' ? (b.exitCode ?? 0) : null,
          });
        },
        probe() {
          probes += 1;
          return Promise.resolve(b.readyAfterProbes !== undefined && probes >= b.readyAfterProbes);
        },
        readFile(path) {
          const content = b.files?.[path];
          return Promise.resolve(
            content === undefined
              ? { ok: false as const, reason: 'not found' }
              : { ok: true as const, content, sizeBytes: content.length, truncated: false },
          );
        },
        kill() {
          if (state === 'running') state = 'killed';
          ledger.running.delete(name);
          ledger.log.push(`kill ${name}`);
          return Promise.resolve();
        },
        close() {
          ledger.open.delete(name);
          ledger.log.push(`close ${name}`);
          return Promise.resolve();
        },
      });
    },
    finish() {
      ledger.finished += 1;
      return Promise.resolve();
    },
  };
  return { provider, ledger };
}

export const role = (fields: Partial<RunRoleSpec> & Pick<RunRoleSpec, 'name'>): RunRoleSpec => ({
  machineId: null,
  level: 'sandbox',
  workdir: null,
  command: `run ${fields.name}`,
  order: 0,
  readiness: { kind: 'none' },
  port: null,
  until: 'exit',
  artifacts: [],
  ...fields,
});

export function makeRun(request: StartRunRequest): RunRecord {
  return newRunRecord({
    id: 'run-1',
    projectId: 'project-1',
    userId: 'user-1',
    serverAdmin: false,
    sourceDir: null,
    request,
    now: Date.now(),
  });
}

export function orchestrator(
  provider: RoleHostProvider,
  Type: typeof RunOrchestrator = RunOrchestrator,
  extra: Partial<OrchestratorDeps> = {},
): RunOrchestrator {
  return new Type({ hosts: provider, placement: null, now: Date.now, pollMs: 5, probeMs: 0, ...extra });
}

/** The 3-role run of the proof: a server (ready on its output, port 7000), then two clients that print and exit. */
export const THREE_ROLES: StartRunRequest = {
  name: 'lobby',
  timeoutSeconds: 30,
  readinessSeconds: 10,
  roles: [
    role({
      name: 'server',
      order: 0,
      port: 7000,
      until: 'teardown',
      readiness: { kind: 'output', pattern: '^listening' },
    }),
    role({ name: 'client-a', order: 1, artifacts: ['out.txt'] }),
    role({
      name: 'client-b',
      order: 1,
      machineId: 'm1',
      level: 'direct',
      workdir: '/w',
      artifacts: ['out.txt', 'gone.txt'],
    }),
  ],
};
