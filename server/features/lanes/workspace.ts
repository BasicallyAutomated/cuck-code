/**
 * The hub's git, lanes, merge queue, coordination and test jobs, per app (A2.20–A2.23). One `CoordinationService` for
 * the app (the agent directory spans projects); per project, a `CuckGitService` over the project's folder and a
 * `LaneService` over it. Git runs where A1.13 runs it: in the project's sandbox on a server (a repository's config
 * and hooks are its code), on this machine in local mode.
 *
 * Lane trees, task branches' trees, best-of-N attempts, crews' trees and test snapshots live OFF the project folder
 * (devices D2): `<WORKTREES_ROOT>/<projectId>/<branch, / as _>`, a local disk, each a `git worktree add` of the
 * project's canonical repository (its folder under PROJECTS_ROOT, the share or wherever it is configured, which keeps
 * the main branch). Trees made before D2 under `<project>/<data folder>/worktrees/` keep working: git still lists
 * them, the registry lists them as `hub_legacy` and they can be wiped, but none is made there any more. Every tree the
 * git service makes or removes is recorded in the working-tree registry the machines module plugs in
 * (`useTreeRegistry`, server/features/machines/trees). Lane records are kept in the database (`DbLaneStore`, A2.21's
 * open sub-line), so the hourly cleanup reaches every project's ended lanes.
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { EnvPolicy } from '../../../packages/tool-host/src/policy/env.ts';
import type { AppServices } from '../../core/module.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode, workspacesOf, type OpenProject } from '../code/workspace.ts';
import { nonAdminsMayWrite } from '../code/writers.ts';
import { CoordinationService } from '../coordination/service.ts';
import { realFolder } from '../git/real-path.ts';
import { localGitRunner, sandboxGitRunner, type GitRunner } from '../git/runner.ts';
import { CuckGitService } from '../git/service.ts';
import type { TreeRegistryHook } from '../git/types.ts';
import type { Person } from '../git/trailers.ts';
import type { MergeNote } from './merge-state.ts';
import { DEFAULT_LANE_SEED_FILES } from './seed-files.ts';
import { LaneService } from './service.ts';
import { OPEN_STATUSES, type CuckLane, type LaneStore } from './store.ts';
import { PersistedLaneStore } from './store-db.ts';

/** Where lane trees lived in a project before devices D2 (`<project>/<data folder>/worktrees`): listed, never made. */
export const worktreesDirOf = (dataFolder: string): string => `${dataFolder}/worktrees`;
const excludeLineOf = (dataFolder: string): string => `/${worktreesDirOf(dataFolder)}/`;

/** Where the hub makes a project's trees (D2): `<WORKTREES_ROOT>/<projectId>`. */
export const hubTreesDirOf = (worktreesRoot: string, projectId: string): string =>
  // Real (../git/real-path.ts): git lists a tree by its real path, so it is made at one too.
  path.join(realFolder(worktreesRoot), projectId);

/** The registry's hook for one project's trees (the machines module's, server/features/machines/trees/hub.ts). */
export type TreeRegistryFactory = (project: OpenProject) => TreeRegistryHook;

export interface ProjectLanes {
  readonly git: CuckGitService;
  readonly lanes: LaneService;
  readonly store: LaneStore;
}

/** Adds the lane trees' folder to the repository's own exclude file once (never to the project's .gitignore). */
async function excludeTrees(dir: string, dataFolder: string): Promise<void> {
  const EXCLUDE_LINE = excludeLineOf(dataFolder);
  const file = path.join(dir, '.git', 'info', 'exclude');
  let current = '';
  try {
    current = await readFile(file, 'utf8');
  } catch {
    // No exclude file yet (or no repository: git will say so on the first call).
  }
  if (current.split('\n').includes(EXCLUDE_LINE)) return;
  try {
    await mkdir(path.dirname(file), { recursive: true });
    await appendFile(file, `${current === '' || current.endsWith('\n') ? '' : '\n'}${EXCLUDE_LINE}\n`);
  } catch {
    // Not a repository: nothing to exclude from.
  }
}

export class LaneWorkspaces {
  readonly #services: AppServices;
  readonly coordination: CoordinationService;
  readonly #projects = new Map<string, Promise<ProjectLanes>>();
  readonly #store: PersistedLaneStore;
  readonly #mergeObservers: ((lane: CuckLane) => void)[] = [];
  #trees: TreeRegistryFactory | null = null;
  /** What the merge back last said of each lane (./merge-back.ts writes it, the lanes view reads it). */
  readonly mergeNotes = new Map<string, MergeNote>();
  /** Each project's list of ignored files to lend its lanes (its settings' laneSeedFiles as last opened). */
  readonly #seedPatterns = new Map<string, readonly string[]>();

  constructor(services: AppServices) {
    this.#services = services;
    // Across people only within a project both can see: until the hub checks that per person, two people's agents
    // never reach each other (`canSee` answers no for someone else's project), so nothing leaks between people.
    this.coordination = new CoordinationService({ visibility: { canSee: () => Promise.resolve(false) } });
    this.#store = new PersistedLaneStore(services.db, {
      onMerged: (lane) => {
        for (const observer of this.#mergeObservers) observer(lane);
      },
      onError: (error) => {
        services.log.warn({ err: error }, 'lanes: a lane record could not be written to the table');
      },
    });
  }

  /** The working-tree registry (the machines module plugs it in at start; absent, nothing is recorded). */
  useTreeRegistry(factory: TreeRegistryFactory | null): void {
    this.#trees = factory;
  }

  /** The lane records (the table's, served from memory). */
  get store(): PersistedLaneStore {
    return this.#store;
  }

  /** Reads the lane records from the table (the lanes module's ready hook: before any request). */
  load(): Promise<void> {
    return this.#store.load();
  }

  async #runner(project: OpenProject): Promise<GitRunner> {
    const execution = await workspacesOf(this.#services).execution(project);
    const env = new EnvPolicy().build(execution.baseEnv);
    return execution.gitSpawn === undefined
      ? localGitRunner({ env, neutral: await nonAdminsMayWrite(this.#services.db, project.place) })
      : sandboxGitRunner(execution.gitSpawn, { hub: project.dir, sandbox: execution.printedRoot }, env);
  }

  /** The git service for `project`, committing for `person`. */
  async git(project: OpenProject, person: Person | null): Promise<CuckGitService> {
    // Trees made here before D2 stay out of git status (a no-op once the line is there).
    await excludeTrees(project.dir, this.#services.config.PROJECT_FOLDER);
    const trees = this.#trees?.(project);
    return new CuckGitService({
      runner: await this.#runner(project),
      repoRoot: project.dir,
      worktreesDir: hubTreesDirOf(this.#services.config.WORKTREES_ROOT, project.id),
      person,
      runHooks: true,
      ...(trees === undefined ? {} : { trees }),
    });
  }

  /**
   * Removes the trees of lanes that ended more than a day ago, in EVERY project with such a lane (the records come from
   * the table, so a project nobody opened since the start is reached too; the module runs it hourly). A project
   * whose folder or git fails is skipped this round. Answers how many trees went.
   */
  async cleanup(): Promise<number> {
    let removed = 0;
    const projects = new Set(this.#store.endedWithTrees().map((lane) => lane.projectId));
    if (projects.size === 0) return 0;
    const principal = await localPrincipal(this.#services.db, this.#services.now());
    for (const projectId of projects) {
      try {
        const project = await openForCode(this.#services.db, this.#services, principal, projectId, 'read');
        removed += (await (await this.lanes(project)).lanes.cleanup(projectId)).length;
      } catch {
        // Its folder or repository is gone or broken: nothing to clean, and the next round tries again.
      }
    }
    return removed;
  }

  /**
   * The open lane `sessionId` works in (the lane's workers name it as a session or subagent), or null. Read from the
   * records only, no git: the sessions module lowers the session's mode ceiling to the lane's (A2.4).
   */
  laneOfSession(projectId: string, sessionId: string): Promise<CuckLane | null> {
    const lanes = this.#store.openOfProject(projectId);
    return Promise.resolve(
      lanes.find(
        (lane) =>
          OPEN_STATUSES.has(lane.status) &&
          lane.workers.some((worker) => worker.kind !== 'person' && worker.id === sessionId),
      ) ?? null,
    );
  }

  /** Calls `observer` right after any lane of this app is merged. */
  onMerged(observer: (lane: CuckLane) => void): void {
    this.#mergeObservers.push(observer);
  }

  /** The lanes of a project this app has opened already, without opening them (no git, no sandbox). */
  opened(projectId: string): Promise<ProjectLanes> | undefined {
    return this.#projects.get(projectId);
  }

  /** The lanes of `project` (one service per project per app). */
  lanes(project: OpenProject): Promise<ProjectLanes> {
    this.#seedPatterns.set(project.id, project.settings.laneSeedFiles ?? DEFAULT_LANE_SEED_FILES);
    let found = this.#projects.get(project.id);
    if (found === undefined) {
      found = (async () => {
        const git = await this.git(project, null);
        const store = this.#store;
        return {
          git,
          store,
          lanes: new LaneService({
            store,
            git,
            coordination: this.coordination,
            now: () => this.#services.now().getTime(),
            mergeNotes: this.mergeNotes,
            seeds: { runner: await this.#runner(project), patterns: (id) => this.#seedPatterns.get(id) ?? [] },
          }),
        };
      })();
      found.catch(() => this.#projects.delete(project.id));
      this.#projects.set(project.id, found);
    }
    return found;
  }
}

const instances = new WeakMap<AppServices, LaneWorkspaces>();

export function laneWorkspacesOf(services: AppServices): LaneWorkspaces {
  let found = instances.get(services);
  if (found === undefined) {
    found = new LaneWorkspaces(services);
    instances.set(services, found);
  }
  return found;
}
