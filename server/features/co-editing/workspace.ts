/**
 * Co-editing per app (A4g.9): one `CoEditService` for the app, and per TREE of a project (its own folder, or a lane's
 * worktree) the disk, git and checks the shared copies of that tree use, made when a copy is first opened in it. Git
 * is the lanes' git service (commits on the agent's branch, never `main`; the safety scan on a server); the checks run
 * in a snapshot inside the project's data folder, through the project's own execution (its sandbox on a server, this
 * machine in local mode).
 *
 *   coEditingOf(services).attach(project)      once per project, before its files are opened
 *   coEditingOf(services).service               the shared copies (the tool port and the routes read it)
 */
import path from 'node:path';
import type { AppServices } from '../../core/module.ts';
import type { OpenProject } from '../code/workspace.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { localRunner, snapshotChecks, type CommandRunner } from './checks.ts';
import { coEditCore, peopleFanout } from './people-live.ts';
import { localDisk } from './ports.ts';
import { CoEditService, MAIN_SPACE, type CoEditProject } from './service.ts';
import { SharedText } from './text.ts';
import { CoEditError } from './types.ts';

/** Exit code of the typecheck line when the project has no TypeScript compiler: reported as `none`, not a failure. */
const NO_TYPECHECK = 78;
const TYPECHECK = `if [ -x node_modules/.bin/tsc ]; then exec node_modules/.bin/tsc --noEmit; else exit ${String(NO_TYPECHECK)}; fi`;
const DEFAULT_TESTS = 'node --test --test-reporter=tap';

/** `sh -c '<command> "$@"' sh <files…>`: the project's test command with the affected files appended. */
export const testArgv = (command: string): readonly string[] => ['sh', '-c', `${command} "$@"`, 'sh'];

function withNone(run: CommandRunner): CommandRunner {
  return async (argv, cwd, timeoutMs, signal) => {
    const outcome = await run(argv, cwd, timeoutMs, signal);
    return argv[2] === TYPECHECK && outcome.status === 'failed' && outcome.output.trim() === ''
      ? { ...outcome, status: 'none', output: 'no TypeScript compiler in this project' }
      : outcome;
  };
}

export class CoEditWorkspaces {
  readonly service: CoEditService;
  readonly #services: AppServices;
  /** The projects readied for co-editing (`attach`), and per project each tree's disk, git and checks. */
  readonly #projects = new Map<string, OpenProject>();
  readonly #trees = new Map<string, Promise<CoEditProject>>();

  constructor(services: AppServices) {
    this.#services = services;
    this.service = new CoEditService({
      now: () => services.now().getTime(),
      changed: peopleFanout(services, () => this.service),
      textOf: (initial) => coEditCore(services).textOf?.(initial) ?? new SharedText(initial),
      project: (projectId, space) => this.#tree(projectId, space),
    });
  }

  /** The disk, git and checks of one tree of `projectId` (`space`: MAIN_SPACE, the project's folder, or a worktree's). */
  #tree(projectId: string, space: string): Promise<CoEditProject> {
    const key = `${projectId}\u0000${space}`;
    const found = this.#trees.get(key);
    if (found !== undefined) return found;
    const project = this.#projects.get(projectId);
    if (project === undefined)
      return Promise.reject(new CoEditError('not_shared', 'this project is not open for co-editing'));
    const made = this.#build(project, space === MAIN_SPACE ? project.dir : space);
    made.catch(() => this.#trees.delete(key));
    this.#trees.set(key, made);
    return made;
  }

  async #build(project: OpenProject, tree: string): Promise<CoEditProject> {
    const services = this.#services;
    const dataFolder = services.config.PROJECT_FOLDER;
    return {
      root: tree,
      disk: localDisk(tree),
      git: await laneWorkspacesOf(services).git(project, null),
      checks: snapshotChecks({
        root: tree,
        dataFolder,
        scratchDir: path.join(project.dir, dataFolder, 'co-edit'),
        typecheck: ['sh', '-c', TYPECHECK],
        test: testArgv(project.settings.testCommand ?? DEFAULT_TESTS),
        run: withNone(localRunner),
      }),
    };
  }

  /**
   * Readies `projectId`'s own folder with a disk, git and checks of the caller's own (a proof with no sandbox;
   * production uses `attach`). Once per project, like `attach`.
   */
  attachWith(projectId: string, project: CoEditProject): void {
    const key = `${projectId}\u0000${MAIN_SPACE}`;
    if (!this.#trees.has(key)) this.#trees.set(key, Promise.resolve(project));
  }

  /**
   * Makes `project` ready for co-editing (once per project per app). Each of its trees gets its own disk, git and
   * checks when a copy is first opened in it: a session's copies are written and committed in the tree the session
   * works in (its lane's worktree, so a commit never lands on `main`; else the project's own folder), never in
   * whichever tree another session readied first.
   */
  async attach(project: OpenProject): Promise<void> {
    this.#projects.set(project.id, project);
    await this.#tree(project.id, MAIN_SPACE);
  }

  /**
   * At app close: every tree's checks stop (their commands killed) and their snapshots go, so no check outlives
   * the app writing in a project's data folder.
   */
  async close(): Promise<void> {
    const trees = [...this.#trees.values()];
    this.#trees.clear();
    await Promise.allSettled(
      trees.map(async (found) => {
        await (await found).checks?.dispose();
      }),
    );
  }
}

const instances = new WeakMap<AppServices, CoEditWorkspaces>();

export function coEditingOf(services: AppServices): CoEditWorkspaces {
  let found = instances.get(services);
  if (found === undefined) {
    found = new CoEditWorkspaces(services);
    instances.set(services, found);
  }
  return found;
}
