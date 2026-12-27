/**
 * One place that turns a request into a project's working tree (A1.13): who may read or work in which project, where
 * its folder is, which sandbox runs its commands, and the tool host every endpoint goes through.
 *
 *   read   anyone who may open the project (./projects-service.ts › openableProjects: who sees it, and any admin of
 *          this app): out of scope is `not_found`
 *   work   writes, commits, branches, terminals and test runs: a personal project's owner; an organisation's member
 *          with `projects.create` or `projects.manage`; the holders of the server's `server.projects.manage` on a
 *          server project; anyone the project is shared with (its members, a personal project's too); any admin of
 *          this app (2026-12-04: admins reach everything)
 *
 * The tool host (packages/tool-host, `createToolHost`) is built per request: its file system is the project's folder
 * on the hub (confined by real path, `.git/` and the project's protected globs refused), its processes, git and
 * terminals the sandbox's (./sandbox-execution.ts). It runs with the caller's consent for exactly the call (`grant`):
 * these are the person's own actions in the editor, not an agent's; the deny list and confinement still apply.
 */
import { createHash } from 'node:crypto';
import { lstat, mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { Kysely } from 'kysely';
import type { CodeProjectSettings } from '../../../src/api/contract/index.ts';
import { projectLayout } from '@cuckcode/agent-runtime/tools';
import { createToolHost } from '../../../packages/tool-host/src/host/dispatch.ts';
import type { HostProcesses, ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import { NodeFs, NodeGit, NodeTestAdapter, neutralGitSpawn } from '../../../packages/tool-host/src/node/index.ts';
import { BUILT_IN_DENY, CommandPolicy, denyRules } from '../../../packages/tool-host/src/policy/commands.ts';
import { EnvPolicy } from '../../../packages/tool-host/src/policy/env.ts';
import { DEFAULT_LIMITS } from '../../../packages/tool-host/src/protocol/limits.ts';
import { can, isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { sessionCheckpoints } from '../git/checkpoint-port.ts';
import type { SecretEnvSource } from '../project-secrets/env.ts';
import { projectsRoot } from '../storage/module.ts';
import { wholeSuiteCommand } from '../test-runs/commands.ts';

/** The name the code workspace's tool host announces: its commands run in the project's sandbox (A2.9 reads it). */
export const CODE_HOST_NAME = 'cc-code';
import type { ProjectPlace } from '../storage/root.ts';
import { projectFolderOf } from '../project-folders/folder.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { localExecution, withGitEnv, type Execution } from './execution.ts';
import { nonAdminsMayWrite } from './writers.ts';
import { projectsDb } from './projects-repo.ts';
import { openableProjects, projectView } from './projects-service.ts';

/** A project as the code endpoints work on it. */
export interface OpenProject {
  readonly id: string;
  readonly name: string;
  readonly place: ProjectPlace;
  readonly settings: CodeProjectSettings;
  /** The folder on the hub (under the storage root): the default one, or the project's own folder setting. */
  readonly dir: string;
}

/** The project `projectId` for `principal`, or `not_found`; `work` also needs the right to change its tree. */
export async function openForCode(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
  projectId: string,
  need: 'read' | 'work',
): Promise<OpenProject> {
  if (!isUuid(projectId)) throw notFound('The project');
  const pdb = projectsDb(db);
  const row = await openableProjects(pdb, principal).where('p.id', '=', projectId).executeTakeFirst();
  if (row === undefined) throw notFound('The project');
  const view = projectView(row as Parameters<typeof projectView>[0]);
  const place: ProjectPlace = { id: row.id, scope: row.scope, orgId: row.org_id, ownerId: row.owner_id };
  if (need === 'work' && !(await mayWork(pdb, principal, place))) {
    throw forbidden('You can open this project but not change it.');
  }
  return {
    id: view.id,
    name: view.name,
    place,
    settings: view.settings,
    // The default folder, or the project's own (a Scratch project's, A1.21/P.20: ../project-folders/folder.ts).
    dir: await projectFolderOf(db, await projectsRoot(services), place, moduleRuns(services, 'project-folders')),
  };
}

async function mayWork(db: ReturnType<typeof projectsDb>, principal: Principal, place: ProjectPlace): Promise<boolean> {
  if (isServerAdmin(principal)) return true;
  if (place.scope === 'personal' && place.ownerId === principal.userId) return true;
  if (place.scope === 'org' && place.orgId === principal.org?.id) {
    if (can(principal, 'projects.create') || can(principal, 'projects.manage')) return true;
  }
  const member = await db
    .selectFrom('code_project_members')
    .select('user_id')
    .where('project_id', '=', place.id)
    .where('user_id', '=', principal.userId)
    .executeTakeFirst();
  return member !== undefined;
}

/** Who a commit is by (the signed-in person; git needs a name and an address). */
export interface Identity {
  readonly name: string;
  readonly email: string;
}

/** The sandbox and execution of each project, kept per app instance. */
export class Workspaces {
  readonly #local = new Map<string, Promise<Execution>>();
  /** The app (its database: who may change a project, ./writers.ts); absent in a bare instance. */
  readonly #services: AppServices | undefined;

  constructor(services?: AppServices) {
    this.#services = services;
  }

  /**
   * Where `project`'s commands run: on the person's own machine with their own environment (L.13: the archived
   * The old hosted build's per-project sandbox is gone). `secrets` (A3.14) is taken for the callers' sake and read by nothing
   * here: a command on this machine runs with the person's own environment.
   */
  execution(project: OpenProject, _secrets?: SecretEnvSource): Promise<Execution> {
    let local = this.#local.get(project.id);
    if (local === undefined) {
      local = localExecution(project.dir);
      this.#local.set(project.id, local);
    }
    return local;
  }

  /** The project is being deleted: its execution is not kept for it any more. */
  forget(projectId: string): void {
    this.#local.delete(projectId);
  }

  /** The project's network settings changed (A4b.3): nothing to do, its commands run on this machine. */
  networkChanged(_project: OpenProject): Promise<void> {
    return Promise.resolve();
  }

  /**
   * A tool host on `project` for one request (its git identity is the caller's). An agent session's host names the
   * session (`checkpointSession`): its `checkpoint.*` then keeps each checkpoint as a hidden ref
   * `refs/cuck/checkpoints/<session>/<n>` in the project's repository (A2.20), so a later turn's host, or the restore
   * endpoint's, finds the checkpoints an earlier one made. `secrets`: as for `execution` (a session's host passes the
   * session person's; the editor's own requests pass none).
   */
  async host(
    project: OpenProject,
    identity: Identity,
    options: {
      readonly checkpointSession?: string;
      readonly secrets?: SecretEnvSource;
      /** Wraps how its commands run (local mode's sandbox for an agent session: server/features/sessions). */
      readonly processes?: (inner: HostProcesses) => HostProcesses;
      /**
       * Roots the host at another folder of this machine than the project's (a background test run's snapshot of
       * the project's tree, under the worktrees folder): its files and commands are that folder's.
       */
      readonly root?: string;
    } = {},
  ): Promise<ToolHost> {
    const execution =
      options.root === undefined ? await this.execution(project, options.secrets) : await localExecution(options.root);
    // A1.21: an agent session in a project whose folder is not a repository itself keeps its repositories in
    // `repos/` (the layout's folder for them), which is there from the session's first turn.
    if (options.checkpointSession !== undefined) await ensureReposFolder(project.dir);
    const fs = await NodeFs.create(options.root ?? project.dir);
    const env = new EnvPolicy().build(execution.baseEnv);
    const gitEnv = {
      ...env,
      GIT_AUTHOR_NAME: identity.name,
      GIT_AUTHOR_EMAIL: identity.email,
      GIT_COMMITTER_NAME: identity.name,
      GIT_COMMITTER_EMAIL: identity.email,
    };
    // Accounts phase 5: git on a repository someone who is not an admin may change runs here with nothing of the
    // repository's executed (no hook, no fsmonitor, no program its config names: ../../../packages/tool-host/src/node/
    // git-safety.ts); one only admins may change runs as before.
    const gitSpawn =
      execution.gitSpawn ??
      (this.#services !== undefined && (await nonAdminsMayWrite(this.#services.db, project.place))
        ? neutralGitSpawn(fs.root)
        : undefined);
    const git = new NodeGit(fs, {
      env: gitEnv,
      maxOutputBytes: DEFAULT_LIMITS.maxOutputBytes,
      runHooks: project.settings.runGitHooks,
      ...(gitSpawn === undefined ? {} : { spawn: gitSpawn }),
    });
    const checkpoints =
      options.checkpointSession === undefined
        ? undefined
        : sessionCheckpoints({
            root: fs.root,
            sessionId: options.checkpointSession,
            env: gitEnv,
            ...(gitSpawn === undefined ? {} : { spawn: gitSpawn }),
          });
    const tests = new NodeTestAdapter(fs, {
      // None named: the tree's own runner (../test-runs/commands.ts), never every file under plain node.
      command: await wholeSuiteCommand(fs.root, project.settings.testCommand),
      printedRoot: execution.printedRoot,
    });
    // A sandbox's commands (HOME=/tmp) get the caller's git identity and the project's folder as a safe directory.
    const withGit =
      execution.gitSpawn === undefined ? undefined : withGitEnv(execution.baseEnv, identity, execution.printedRoot);
    const commandEnv =
      withGit === undefined ? { host: execution.baseEnv } : { host: withGit.env, passthrough: withGit.names };
    return createToolHost({
      name: CODE_HOST_NAME,
      version: '1.0.0',
      platform: 'linux',
      backend: {
        fs,
        processes: options.processes === undefined ? execution.processes : options.processes(execution.processes),
        git,
        tests,
        ...(checkpoints === undefined ? {} : { checkpoints }),
      },
      paths: { rootAbsolute: fs.root },
      env: commandEnv,
      permissions: {
        mode: 'ask',
        commands: new CommandPolicy({
          deny: [...BUILT_IN_DENY, ...denyRules(project.settings.denyCommands, 'project')],
          allow: [...project.settings.allowCommands],
        }),
      },
      protectedPaths: [...project.settings.protectedPaths],
      etag: (data) => `sha256:${createHash('sha256').update(data).digest('hex')}`,
    });
  }
}

const REPOS_FOLDER = projectLayout('.app').folders.repository;

/** `repos/` in a project folder that is not a repository itself (made once; a repository's root is left as it is). */
async function ensureReposFolder(dir: string): Promise<void> {
  if ((await lstat(path.join(dir, '.git')).catch(() => null)) !== null) return;
  await mkdir(path.join(dir, REPOS_FOLDER), { recursive: true, mode: 0o700 }).catch(() => undefined);
}

const instances = new WeakMap<AppServices, Workspaces>();

export function workspacesOf(services: AppServices): Workspaces {
  let workspaces = instances.get(services);
  if (workspaces === undefined) {
    workspaces = new Workspaces(services);
    instances.set(services, workspaces);
  }
  return workspaces;
}
