/**
 * The hub's side of the git, lanes, tests and agents tool folders (packages/agent-runtime/src/tools/{git,lanes,
 * tests,agents}): adapters from this lane's services to the shapes the runtime's tools take. The session host (A2.2,
 * CC9) attaches them to a session's ports:
 *
 *   attachHostExtension(ports, LANES, lanesToolPort(lanes));
 *   attachHostExtension(ports, TESTS, testsToolPort({ tests, lanes, sessionLane, command }));
 *   attachHostExtension(ports, AGENTS, anySessionAgentsPort(…));   (../sessions/session-messages.ts)
 *   attachHostExtension(ports, GIT_CONTEXT, gitToolContext({ lanes, sessionLane, provenance }));
 *
 * A server session's TESTS port (A2.29 with A2.22, A3.27): `sessionTestsPort` over the project's own background
 * test-job service on this hub (`projectTestJobs`: a snapshot of the lane's tree, its commands in the project's
 * sandbox, a slot on the hub's machine) and the lane the session works in (`sessionLaneIn`). Each job's fleet slot is
 * owned by the session's lease (`sessionLeaseId`, beaten while its turns run), and serves a RESULT: when the session
 * dies the run still finishes and keeps what it found for whoever re-attaches.
 */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  GitToolContext,
  LanesToolPort,
  TestJobListing,
  TestsToolPort,
} from '../../../packages/agent-runtime/src/tools/index.ts';
import type { PlacementPort, PlacementRequest, PlacementTicket } from '../../../packages/agent-runtime/src/ports.ts';
import { DEFAULT_TEST_POLICY, type TestPolicy } from '../../../packages/agent-runtime/src/policy/working-policy.ts';
import { EnvPolicy } from '../../../packages/tool-host/src/policy/env.ts';
import type { TestRunOutput } from '../../../packages/tool-host/src/protocol/tools.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode, workspacesOf, type OpenProject } from '../code/workspace.ts';
import { nonAdminsMayWrite } from '../code/writers.ts';
import type { JobOwner } from '../fleet/admission.ts';
import { fleetOf } from '../fleet/module.ts';
import { FleetPlacement, type CapabilityPlacementRequest } from '../fleet/placement.ts';
import { HUB_MACHINE_ID } from '../fleet/service.ts';
import { localGitRunner, sandboxGitRunner, type GitRunner } from '../git/runner.ts';
import { TestJobService, type TestExecutor, type TestJobView } from '../test-runs/service.ts';
import { runnerOutputPort } from '../quality/lanes/hygiene-ports.ts';
import type { LaneService } from './service.ts';
import { OPEN_STATUSES, type CuckLane } from './store.ts';
import { laneWorkspacesOf } from './workspace.ts';
import {
  beforeReader,
  firstCheckpoint,
  lendDependencies,
  returnDependencies,
  treeBefore,
  type TreeBeforeInput,
} from './snapshot-trees.ts';

/** The lane a session works on, or null. */
export type SessionLane = (sessionId: string) => Promise<CuckLane | null>;

export function lanesToolPort(lanes: LaneService): LanesToolPort {
  return {
    async list(projectId) {
      return (await lanes.list(projectId)).map((lane) => ({
        id: lane.id,
        title: lane.title,
        branch: lane.branch,
        base: lane.base,
        status: lane.status,
        ahead: lane.ahead,
        behind: lane.behind,
        claims: lane.claims,
        overlaps: lane.overlaps,
        testState: lane.testState,
        mergeReady: lane.mergeReady,
        workers: lane.workers.map((worker) => worker.name),
        merge: lane.merge,
      }));
    },
  };
}

const listing = (job: TestJobView): TestJobListing => ({
  id: job.id,
  status: job.status,
  snapshot: job.snapshot,
  stale: job.stale,
  cached: job.cached,
  summary: job.summary,
  files: job.files,
  note: job.note,
  waitingFor: job.waitingFor,
  output: job.output,
});

export function testsToolPort(options: {
  readonly tests: TestJobService;
  readonly sessionLane: SessionLane;
  /** The project's test command (its settings), or null when it names none: the tree's own runner runs then. */
  readonly command: (projectId: string) => Promise<string | null>;
  /** The project's working policy (its `testPolicy` setting, A4g.14): what `run_tests` selects by default. */
  readonly policy?: (projectId: string) => Promise<TestPolicy>;
}): TestsToolPort {
  return {
    async policy(sessionId) {
      const lane = await options.sessionLane(sessionId);
      if (lane === null || options.policy === undefined) return DEFAULT_TEST_POLICY;
      return options.policy(lane.projectId);
    },
    async start(sessionId, { targeted }) {
      const lane = await options.sessionLane(sessionId);
      if (lane === null)
        return {
          ok: false,
          reason:
            'run_tests runs the project’s test command in a lane (a branch), and this session has none. To have the result counted, pass your test command to finish_task as testCommand (it is run there), or open a lane',
        };
      const command = await options.command(lane.projectId);
      if (command?.trim() === '') return { ok: false, reason: 'the project’s test command is blank' };
      const job = await options.tests.start({
        projectId: lane.projectId,
        sessionId,
        laneId: lane.id,
        worktree: lane.tree.path,
        branch: lane.branch,
        base: lane.base,
        command,
        targeted,
        label: lane.title,
      });
      return { ok: true, job: listing(job) };
    },
    async get(sessionId, jobId) {
      try {
        const job = await options.tests.view(jobId);
        return job.sessionId === sessionId ? listing(job) : null;
      } catch {
        return null;
      }
    },
  };
}

export function gitToolContext(options: {
  readonly sessionLane: SessionLane;
  /** The session's model and the reviewer's last verdict, for the trailers. */
  readonly provenance: (
    sessionId: string,
  ) => Promise<{ readonly model: string | null; readonly reviewer: string | null }>;
}): GitToolContext {
  return {
    async worktreeFor(sessionId) {
      const lane = await options.sessionLane(sessionId);
      return lane === null || lane.treeRemoved ? null : lane.tree.path;
    },
    async provenanceFor(sessionId) {
      const lane = await options.sessionLane(sessionId);
      const { model, reviewer } = await options.provenance(sessionId);
      return {
        'Cuck-Session': sessionId,
        ...(model === null ? {} : { 'Cuck-Model': model }),
        ...(reviewer === null ? {} : { 'Cuck-Reviewer': reviewer }),
        ...(lane === null ? {} : { 'Cuck-Lane': lane.id }),
      };
    },
  };
}

// ── a server session's TESTS port (A2.29, A3.27) ────────────────────────────────────────────────────────────────

/** The fleet owner of a hub session's jobs: its lease is the session itself, beaten while its turns run (A3.27). */
export const sessionLeaseId = (sessionId: string): string => `session:${sessionId}`;

/**
 * Who owns a job a placement request asks for (A3.27): a session's job is owned by the session's lease and serves a
 * result (it finishes when the session dies, its output kept at `logRef` when it has a stored log); a project's own
 * job has no owner.
 */
export function sessionJobOwner(request: PlacementRequest, logRef: string | null = null): JobOwner | undefined {
  if (request.ledger.kind !== 'session') return undefined;
  return {
    leaseId: sessionLeaseId(request.ledger.sessionId),
    serves: 'result',
    ...(logRef === null ? {} : { logRef }),
  };
}

/** The open lane a session of `projectId` works in, from the lane records this app holds (no git). */
export function sessionLaneIn(services: AppServices, projectId: string): SessionLane {
  return async (sessionId) => {
    const lane = await laneWorkspacesOf(services).laneOfSession(projectId, sessionId);
    return lane !== null && OPEN_STATUSES.has(lane.status) && !lane.treeRemoved && lane.tree.machineId === null
      ? lane
      : null;
  };
}

/** Who a test snapshot's commit and a test run's host are by (never a person: nobody wrote them). */
const TESTS_PERSON = { name: 'Background tests', email: 'tests@cuck.invalid' };

/** git for `project` where its commands run: the project's sandbox on a server, this machine in local mode. */
export async function gitRunnerOf(services: AppServices, project: OpenProject): Promise<GitRunner> {
  const execution = await workspacesOf(services).execution(project);
  const env = new EnvPolicy().build(execution.baseEnv);
  return execution.gitSpawn === undefined
    ? localGitRunner({ env, neutral: await nonAdminsMayWrite(services.db, project.place) })
    : sandboxGitRunner(execution.gitSpawn, { hub: project.dir, sandbox: execution.printedRoot }, env);
}

/**
 * The snapshot commit of a lane's tree as it is now, edits not yet committed included: the tree staged into an index
 * of its own (the lane's own index and files are never touched), written as a commit whose parent is the lane's HEAD.
 */
export function treeCheckpoint(services: AppServices, project: OpenProject) {
  return async (worktree: string, label: string): Promise<string> => {
    const git = await gitRunnerOf(services, project);
    const run = async (args: readonly string[], env?: Readonly<Record<string, string>>): Promise<string> => {
      const result = await git.run(worktree, args, env === undefined ? {} : { env });
      if (result.code !== 0) throw new Error(`git ${args[0] ?? ''}: ${result.stderr.trim().slice(0, 200)}`);
      return result.stdout.trim();
    };
    // An index of the tree's own (its git dir: one per lane tree), as git prints it where it runs (the sandbox).
    const gitDir = await run(['rev-parse', '--path-format=absolute', '--git-dir']);
    const index = { GIT_INDEX_FILE: `${gitDir}/cc-test-snapshot-index` };
    await run(['read-tree', 'HEAD'], index);
    await run(['add', '-A', '--', '.'], index);
    const tree = await run(['write-tree'], index);
    const identity = {
      GIT_AUTHOR_NAME: TESTS_PERSON.name,
      GIT_AUTHOR_EMAIL: TESTS_PERSON.email,
      GIT_COMMITTER_NAME: TESTS_PERSON.name,
      GIT_COMMITTER_EMAIL: TESTS_PERSON.email,
    };
    return run(['commit-tree', tree, '-p', 'HEAD', '-m', label], identity);
  };
}

const quoteArg = (arg: string): string => `'${arg.replace(/'/g, `'\\''`)}'`;

/**
 * The commit of a task's tree as it was before its change (./snapshot-trees.ts › treeBefore), for the definition of
 * done's `runBefore`; null when it cannot be told apart from the tree as it is.
 */
export async function projectTreeBefore(
  services: AppServices,
  project: OpenProject,
  input: TreeBeforeInput,
): Promise<{ readonly commit: string; readonly added: readonly string[] } | null> {
  return treeBefore(await gitRunnerOf(services, project), input);
}

/** Files of a task's tree as they were before its change (./snapshot-trees.ts › beforeReader). */
export async function projectFilesBefore(
  services: AppServices,
  project: OpenProject,
  input: Omit<TreeBeforeInput, 'changedPaths'>,
): Promise<(file: string) => Promise<string | null>> {
  return beforeReader(await gitRunnerOf(services, project), input);
}

/**
 * Runs a job in a tool host ROOTED AT the snapshot's folder (a snapshot lives under the worktrees folder, outside the
 * project's: a host rooted at the project refused every run as `outside_root`), with the source tree's dependencies
 * lent for the run (./snapshot-trees.ts).
 */
function projectExecutor(services: AppServices, project: OpenProject): TestExecutor {
  return {
    async run({ cwd, command, files, signal, source }): Promise<TestRunOutput> {
      const full = files === null || files.length === 0 ? command : `${command} ${files.map(quoteArg).join(' ')}`;
      const inProject = path.resolve(cwd) === path.resolve(project.dir);
      const lent = source === undefined || inProject ? [] : await lendDependencies(source, cwd);
      const host = await workspacesOf(services).host(project, TESTS_PERSON, inProject ? {} : { root: cwd });
      try {
        const result = await host.call(
          { id: 'bg-test', tool: 'test.run', input: { command: full, cwd: '.' } },
          { signal, grant: true },
        );
        if (result.ok) return result.output as TestRunOutput;
        return {
          status: 'error',
          summary: { total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0 },
          suites: [],
          format: 'none',
          exitCode: null,
          output: `${result.error.code}: ${result.error.message}`,
        };
      } finally {
        await host.dispose();
        await returnDependencies(lent);
      }
    },
  };
}

/**
 * The fleet's placement with each job owned (A3.27): a session's job is owned by the session's lease and serves a
 * result; its slot is the hub's (the run happens in the project's sandbox there), a pin with its reason.
 */
export function ownedPlacement(
  inner: Pick<FleetPlacement, 'place' | 'status' | 'release'>,
  ownerOf: (request: PlacementRequest) => JobOwner | undefined,
  pollMs = 100,
): PlacementPort & { placed(ticketId: string): Promise<PlacementTicket> } {
  return {
    place(request, signal) {
      const owner = ownerOf(request);
      const owned: CapabilityPlacementRequest = {
        ...request,
        machineId: request.machineId ?? HUB_MACHINE_ID,
        pinReason: 'a test job runs in the project sandbox on the hub',
        ...(owner === undefined ? {} : { owner }),
      };
      return inner.place(owned, signal);
    },
    status: (ticketId) => inner.status(ticketId),
    release: (ticketId) => inner.release(ticketId),
    async placed(ticketId) {
      for (;;) {
        const ticket = await inner.status(ticketId);
        if (ticket.status.state !== 'queued') return ticket;
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
    },
  };
}

const testJobs = new WeakMap<AppServices, Map<string, Promise<TestJobService>>>();

/**
 * The background test-job service of `project` on this hub (one per project per app; jobs live in its memory, their
 * fleet slots on the board). A finished run tells the session at its next step and records the lane's test state.
 */
export function projectTestJobs(services: AppServices, project: OpenProject): Promise<TestJobService> {
  let perProject = testJobs.get(services);
  if (perProject === undefined) {
    perProject = new Map();
    testJobs.set(services, perProject);
  }
  let found = perProject.get(project.id);
  if (found === undefined) {
    found = (async () => {
      const fleet = fleetOf(services);
      if (fleet === undefined) throw new Error('this server has no fleet to place test runs on');
      const workspaces = laneWorkspacesOf(services);
      const { git, lanes } = await workspaces.lanes(project);
      const placement = ownedPlacement(
        new FleetPlacement(fleet, { userId: 'system:tests', fleetAdmin: true }, () => `tests-${randomUUID()}`),
        (request) => sessionJobOwner(request),
      );
      return new TestJobService({
        git,
        dataFolder: services.config.PROJECT_FOLDER,
        placement,
        executor: projectExecutor(services, project),
        checkpoint: treeCheckpoint(services, project),
        now: () => services.now().getTime(),
        onResult(event) {
          if (event.sessionId !== null) {
            workspaces.coordination.deliverEvent(event.sessionId, {
              source: 'tests',
              laneId: event.laneId,
              text: event.text,
            });
          }
          if (event.laneId !== null) {
            void lanes.recordTest(event.laneId, { status: event.status, commit: event.commit }).catch(() => undefined);
          }
        },
      });
    })();
    found.catch(() => perProject.delete(project.id));
    perProject.set(project.id, found);
  }
  return found;
}

/**
 * `run_tests` / `get_test_job` for `principal`'s session in `projectId` (A2.29): the session's lane (or, with no lane, the
 * project folder's checked-out tree) is tested on a snapshot in the project's sandbox with the project's own test
 * command (the Code tab's), else the tree's own runner (../test-runs/commands.ts), the job owned by the session's
 * lease (A3.27). One the person may not work in is refused.
 */
export function sessionTestsPort(services: AppServices, principal: Principal, projectId: string): TestsToolPort {
  const opened = (need: 'read' | 'work'): Promise<OpenProject> =>
    withTenant(services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
      openForCode(db, services, principal, projectId, need),
    );
  let service: Promise<TestJobService> | null = null;
  let command: string | null = null;
  const tests = (): Promise<TestJobService> =>
    (service ??= opened('work').then((project) => {
      command = project.settings.testCommand;
      return projectTestJobs(services, project);
    }));
  const folder = async (): Promise<ProjectFolder> => {
    const project = await opened('work');
    const { git } = await laneWorkspacesOf(services).lanes(project);
    const runner = await gitRunnerOf(services, project);
    return {
      projectId: project.id,
      dir: project.dir,
      branch: (await git.headBranch()) ?? 'HEAD',
      async dirty() {
        const status = await runner.run(project.dir, ['status', '--porcelain']);
        return status.code !== 0 || status.stdout.trim() !== '';
      },
      sessionStart: (sessionId) => firstCheckpoint(runner, project.dir, sessionId),
    };
  };
  // Read when a run starts (never cached): a project switched to thorough mid-session tests that way from then on.
  const policy = async (): Promise<TestPolicy> => (await opened('read')).settings.testPolicy;
  // Round two (lane HYGIENE): the runner-output port rides with the tests port (attached as RUNNER_OUTPUT).
  return {
    ...lazyTestsPort(tests, sessionLaneIn(services, projectId), () => Promise.resolve(command), policy, folder),
    output: runnerOutputPort(services, principal),
  };
}

/** The project folder a lane-less session works in (the checked-out tree), for `run_tests` there. */
interface ProjectFolder {
  readonly projectId: string;
  readonly dir: string;
  /** The checked-out branch's name (or `HEAD` when detached). */
  readonly branch: string;
  /** Whether the tree has edits not yet committed. */
  dirty(): Promise<boolean>;
  /**
   * The session's first checkpoint (its tree before its first turn): a targeted run selects by what changed since,
   * the session's commits included. Null: none known.
   */
  sessionStart(sessionId: string): Promise<string | null>;
}

/**
 * `testsToolPort` over a service opened on first use (no sandbox, no git until a session runs its tests). A session
 * with a lane tests the lane; one with none (the default for a chat) tests the project folder's checked-out tree the
 * same way: the same job service, step selection and policy, the changes since the session's first checkpoint (else
 * HEAD) as what a targeted run selects by.
 */
function lazyTestsPort(
  tests: () => Promise<TestJobService>,
  sessionLane: SessionLane,
  command: () => Promise<string | null>,
  policy: () => Promise<TestPolicy>,
  folder: () => Promise<ProjectFolder>,
): TestsToolPort {
  const port = async (): Promise<TestsToolPort> =>
    testsToolPort({ tests: await tests(), sessionLane, command: () => command(), policy: () => policy() });
  return {
    policy: () => policy(),
    async start(sessionId, options) {
      if ((await sessionLane(sessionId)) !== null) return (await port()).start(sessionId, options);
      const [service, where] = await Promise.all([tests(), folder()]);
      const cmd = await command();
      if (cmd?.trim() === '') return { ok: false, reason: 'the project’s test command is blank' };
      // The files the session touched: since its first checkpoint (its commits included), else since HEAD. A clean
      // tree with no such start has no changes to select by: everything runs, and the job says why.
      const start = options.targeted ? await where.sessionStart(sessionId) : null;
      const targeted = options.targeted && (start !== null || (await where.dirty()));
      const job = await service.start({
        projectId: where.projectId,
        sessionId,
        laneId: null,
        worktree: where.dir,
        branch: where.branch,
        base: start ?? 'HEAD',
        command: cmd,
        targeted,
        label: where.branch,
        ...(options.targeted && !targeted
          ? { note: 'Every test runs: the tree has no changes since its last commit to select tests by.' }
          : {}),
      });
      return { ok: true, job: listing(job) };
    },
    async get(sessionId, jobId) {
      return (await port()).get(sessionId, jobId);
    },
  };
}
