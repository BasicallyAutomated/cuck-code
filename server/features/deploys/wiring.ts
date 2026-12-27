/**
 * The deploy production wiring (ledger P.1, L.9): the one place that builds the deploy protocol (./protocol.ts) over
 * the real deploy runner and the record on the engine's local disk, and the deploy desk (./desk.ts) whose accepted
 * cards are the protocol's only way in. Local mode (./local.ts) calls it with its app-settings targets and their rules,
 * and, when the settings name this app's own deployment (D.7), its clearance (./self-clearance.ts: the self-update
 * proof's result) and the plan from the code (./self-plan-rules.ts). Without one nothing is ever cleared
 * (NO_SELF_DEPLOY). ./verify-local-desk.test.ts and ./verify-local-self.test.ts prove this wiring.
 *
 * `start()` must run before any session does: it is `recover()` (an open deploy found on disk holds the sessions until
 * its job settles) and, with none, starts them.
 */
import { join } from 'node:path';
import { createDeployToolSet, type ToolSet } from '@cuckcode/agent-runtime/tools';
import { RunnerClient, RunnerRefused, RunnerUnreachable } from '../../../deploy-runner/src/client.ts';
import type { JobRecord, JobView } from '../../../deploy-runner/src/types.ts';
import type { DeployRules } from './access.ts';
import { DeployDesk, type DeskDeps, type DeskRunner } from './desk.ts';
import {
  NO_SELF_DEPLOY,
  RunnerDown,
  SelfDeploy,
  type ClearanceAnswer,
  type Coupling,
  type SelfDeployDeps,
  type SessionGate,
} from './protocol.ts';
import type { SelfPlan, SelfPlanRefusal } from './self-plan-rules.ts';
import { runnerPort } from './runner-port.ts';
import { fileStore } from './state.ts';

export interface RunnerSettings {
  readonly url: string;
  readonly clientId: string;
  readonly secret: string;
}

export interface SelfDeploySettings {
  readonly runner: RunnerSettings;
}

/**
 * A verifier's mutants (never set in production): `cardBypassed` deploys without the person's accept,
 * `noRecover` starts the sessions without `recover()`, `agentPlanTrusted` takes a self deploy's plan from the agent,
 * `pauseAtSubmit` holds the sessions from the accept on (through the whole build), `reportBeforeResume` tells the
 * outcome before the sessions resume, `clearanceIgnored` deploys this app without the self-update proof,
 * `strandedRuns` runs the sessions when this version cannot reach the runner while an update is open (./local.ts),
 * `turnBound` starts nothing for an accept that comes after the asking turn ended (the old rule, ./desk.ts).
 */
export const DEPLOY_WIRING_MUTANTS = [
  'cardBypassed',
  'noRecover',
  'agentPlanTrusted',
  'pauseAtSubmit',
  'reportBeforeResume',
  'clearanceIgnored',
  'strandedRuns',
  'turnBound',
] as const;
export type DeployWiringMutant = (typeof DEPLOY_WIRING_MUTANTS)[number];

export interface WireOptions {
  readonly settings: SelfDeploySettings;
  /** Who may ask for which target (./access.ts › localDeployRules). */
  readonly rules: DeployRules;
  readonly sessions: SessionGate;
  /** The engine's local disk (the record goes beside its journal). */
  readonly stateDir: string;
  readonly askerOf: DeskDeps['askerOf'];
  readonly runOf: DeskDeps['runOf'];
  readonly ask: DeskDeps['ask'];
  /** A notice in a session's transcript: the desk's and the protocol's report both land there. */
  readonly notice: (sessionId: string, text: string) => Promise<void>;
  /** An instant as the person who asked reads it (their time zone); absent: UTC. */
  readonly formatTime?: (at: Date) => Promise<string>;
  readonly newId: () => string;
  readonly log: (line: string) => void;
  readonly pollMs?: number;
  readonly mutant?: DeployWiringMutant;
  /** A test's protocol in place of `SelfDeploy` (production builds `SelfDeploy`). */
  readonly protocol?: (deps: SelfDeployDeps) => SelfDeploy;
  /** This app's own deployment's clearance (absent: NO_SELF_DEPLOY, nothing is cleared). */
  readonly clearance?: { check(): Promise<ClearanceAnswer> };
  /** This app's own deployment's plan, from the code (absent: no `self` target). */
  readonly selfPlan?: (version: string) => Promise<SelfPlan | SelfPlanRefusal>;
}

/** The protocol with one of its rules weakened, for a verifier's mutant (never built in production). */
class MutantSelfDeploy extends SelfDeploy {
  readonly #mutant: DeployWiringMutant;
  constructor(deps: SelfDeployDeps, mutant: DeployWiringMutant) {
    super(deps);
    this.#mutant = mutant;
  }
  protected override pausesAtSubmit(coupling: Coupling): boolean {
    return this.#mutant === 'pauseAtSubmit' ? this.pausesSessions(coupling) : super.pausesAtSubmit(coupling);
  }
  protected override resumesBeforeReport(): boolean {
    return this.#mutant !== 'reportBeforeResume';
  }
  protected override async requireClearance(coupling: Coupling): Promise<string | null> {
    return this.#mutant === 'clearanceIgnored' ? null : super.requireClearance(coupling);
  }
}

const PROTOCOL_MUTANTS: ReadonlySet<DeployWiringMutant> = new Set([
  'pauseAtSubmit',
  'reportBeforeResume',
  'clearanceIgnored',
]);

export interface SelfDeployWiring {
  readonly protocol: SelfDeploy;
  readonly desk: DeployDesk;
  /** The agent's `deploys` tools over the desk. */
  readonly toolset: ToolSet;
  /** Before any session runs: holds them while an open deploy settles (in the background), else starts them. */
  start(): Promise<void>;
}

function deskRunner(settings: RunnerSettings): DeskRunner {
  const client = new RunnerClient({ baseUrl: settings.url, clientId: settings.clientId, secret: settings.secret });
  const guarded = async <T>(body: () => Promise<T>): Promise<T> => {
    try {
      return await body();
    } catch (error) {
      if (error instanceof RunnerUnreachable) throw new RunnerDown(error.message);
      throw error;
    }
  };
  return {
    jobs: (limit) => guarded(async () => (await client.call('GET', `/v1/jobs?limit=${String(limit)}`)) as JobRecord[]),
    job: (jobId) =>
      guarded(async () => {
        try {
          return (await client.call('GET', `/v1/jobs/${encodeURIComponent(jobId)}`)) as JobView;
        } catch (error) {
          if (error instanceof RunnerRefused && error.code === 'not_found') return 'not_found';
          throw error;
        }
      }),
  };
}

export function wireSelfDeploy(options: WireOptions): SelfDeployWiring {
  const { runner } = options.settings;
  const { rules } = options;
  const deps: SelfDeployDeps = {
    runner: runnerPort(runner),
    sessions: options.sessions,
    clearance: options.clearance ?? NO_SELF_DEPLOY,
    store: fileStore(join(options.stateDir, 'self-deploy.json')),
    coupling: rules.coupling,
    report: options.notice,
    ...(options.formatTime === undefined ? {} : { formatTime: options.formatTime }),
    log: options.log,
    ...(options.pollMs === undefined ? {} : { pollMs: options.pollMs }),
  };
  const mutant = options.mutant;
  const protocol =
    options.protocol?.(deps) ??
    (mutant !== undefined && PROTOCOL_MUTANTS.has(mutant) ? new MutantSelfDeploy(deps, mutant) : new SelfDeploy(deps));
  const desk = new DeployDesk({
    rules,
    protocol,
    runner: deskRunner(runner),
    askerOf: options.askerOf,
    runOf: options.runOf,
    ask: options.ask,
    notice: options.notice,
    newId: options.newId,
    log: options.log,
    ...(options.selfPlan === undefined ? {} : { selfPlan: options.selfPlan }),
    ...(mutant === 'cardBypassed' || mutant === 'agentPlanTrusted' || mutant === 'turnBound' ? { mutant } : {}),
  });
  return {
    protocol,
    desk,
    toolset: createDeployToolSet(desk.access),
    start() {
      if (options.mutant === 'noRecover') return options.sessions.resume();
      // Not awaited past the first answer: an open deploy holds the sessions (the gate stays paused) while it settles.
      protocol.recover().then(
        (settled) => {
          options.log(
            settled === null
              ? 'self-deploy: no open deploy; sessions running'
              : `self-deploy: open deploy settled: ${settled.outcome}`,
          );
        },
        (error: unknown) => {
          options.log(
            `self-deploy: recover failed, sessions stay paused (${error instanceof Error ? error.message : String(error)})`,
          );
        },
      );
      return Promise.resolve();
    },
  };
}
