/**
 * Merge back (2026-11-29: a session's lane): the app's side of the
 * merge queue (./queue.ts) and the integrator (./integrator), which were driven only by scripts/verify/lanes.ts until
 * now. One per app (`mergeBackOf`); per project, one queue and one integrator, built when the project first merges.
 *
 *  - READY: the lane's session (`mark_lane_ready`, ./tool-ports.ts) or the person (Merge back, the lanes module's
 *    `markCodeLaneReady`) marks a lane ready. Refused for a lane with uncommitted changes (Merge back merges what is
 *    committed) or nothing ahead of its base. The integrator then runs the project's queue.
 *  - THE GATE (`gateFor`): the merge commit, made on a snapshot, is checked out on a snapshot of its own (its
 *    dependency folders lent from the lane's tree) and runs the project's checks: its definition of done's tests,
 *    build and command checks when it has one, else its test command; only a pass for THAT commit moves the base, by
 *    compare-and-swap (`CuckGitService.advanceAfterGate`). A project with neither has no checks to run: its gate
 *    passes on a merge that applies cleanly, and the merge says so ("no checks configured").
 *  - NEVER UNDER SOMEONE'S TREE (`hold`): the base is checked out in the project's folder, where another session may
 *    be working. It moves only while no turn runs in the folder and none of the folder's uncommitted files is one the
 *    lane changes (2026-11-30: the person's folder is rarely clean; unrelated uncommitted work never holds a
 *    merge, and the fast-forward leaves it as it is); then the folder is fast-forwarded, so its files are the new head.
 *    Otherwise the lane WAITS and says why. It is asked before the merge and again right before the base moves. A
 *    waiting lane is tried again when a turn in the project ends (`turnEnded`) and every `RETRY_EVERY_MS`.
 *  - A CHAT'S OWN LANE MERGES ITSELF BACK (`turnEnded` with the session, ./store.ts › `mergesItself`): when a turn of
 *    its chat ends with its tree clean and commits ahead of the base it has not been marked ready for, it is marked
 *    ready as if the person pressed Merge back. A conflict or a red gate goes back to its chat (and shows on its card);
 *    the same head is never tried twice.
 *  - DISCARD (`discard`): the person ends a lane without merging it. Its branch and commits stay in git; its tree is
 *    removed by the hourly cleanup a day later; its chat works in the project's folder from its next turn.
 *  - CONFLICTS go back to the lane's session with the conflicting files and hunks (the queue's notice), never
 *    resolved by judgement: only hunks the integrator's policy needs no judgement for (both sides the same, one side
 *    untouched, …) are resolved, the gate still runs on the result, and the merge names them.
 *  - AFTER A MERGE: the lane's session is told and the room hears it (as that session's post); every other lane hears
 *    "main moved" (the queue's announce) and is rebased by the integrator when that is clean and its session is not
 *    working in it; the sessions in the folder hear "main moved" too. The lane ends; its tree is removed by the
 *    lanes' hourly cleanup a day later. The lane's session's NEXT turn starts again from the new head: in the folder
 *    (a fresh lane only when the project asks for a lane per chat, ../sessions/own-lane.ts).
 */
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { runShell, VERIFY_TIMEOUT_MS } from '../acceptance/host.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode, type OpenProject } from '../code/workspace.ts';
import { roomServiceOver } from '../coordination/room-app.ts';
import { projectRoom } from '../coordination/room.ts';
import { definitionReader } from '../done-definitions/service.ts';
import type { CuckGitService } from '../git/service.ts';
import { liveTurnsOf } from '../sessions/live.ts';
import { wholeSuiteCommand } from '../test-runs/commands.ts';
import { activeRecently, peerSessions } from '../sessions/peers.ts';
import { quotedTitle } from '../sessions/peers-brief.ts';
import { Integrator } from './integrator/integrator.ts';
import { TrivialConflictPolicy } from './integrator/policy.ts';
import { LaneError, type LaneService } from './service.ts';
import { agentNameOf } from './session-tools.ts';
import { lendDependencies, returnDependencies } from './snapshot-trees.ts';
import { MergeQueue, type MergeGate, type MergeOutcome } from './queue.ts';
import { mergesItself, OPEN_STATUSES, type CuckLane } from './store.ts';
import { laneWorkspacesOf } from './workspace.ts';

/** How often lanes waiting on the project folder are tried again (besides at each turn's end). */
export const RETRY_EVERY_MS = 20_000;
/** How many times one run tries a lane again whose base moved while its gate ran. */
const STALE_RETRIES = 3;
/** How much of a failing check's output the lane is told. */
const OUTPUT_LINES = 15;

const tail = (text: string, lines: number): string => text.replace(/\s+$/, '').split('\n').slice(-lines).join('\n');
const short = (sha: string): string => sha.slice(0, 7);

/**
 * The commands a project's merge gate runs (see the header); none: the project has no checks configured. Null: a
 * `tests` check with no command anywhere, run with the tree's own runner (../test-runs/commands.ts), decided on the
 * merge's snapshot.
 */
export async function gateCommands(services: AppServices, project: OpenProject): Promise<readonly (string | null)[]> {
  if (moduleRuns(services, 'done-definitions')) {
    const definition = await definitionReader(services)(project.id);
    if (definition !== null) {
      const commands = definition.checks.flatMap((check): (string | null)[] => {
        if (check.kind === 'tests') return [check.command ?? project.settings.testCommand];
        if (check.kind === 'build' || check.kind === 'command') return [check.command];
        return [];
      });
      if (commands.length > 0) return commands;
    }
  }
  return project.settings.testCommand === null ? [] : [project.settings.testCommand];
}

/** The merge gate of `project`: its checks on a snapshot of exactly the merge commit (see the header). */
export function gateFor(services: AppServices, project: OpenProject, lanes: LaneService): MergeGate {
  return async (commit, lane) => {
    const checks = await gateCommands(services, project);
    if (checks.length === 0)
      return {
        passed: true,
        summary:
          'no checks configured (no definition of done and no test command): the merge only had to apply cleanly',
      };
    const dir = await lanes.git.snapshot(commit);
    const source =
      lane.tree.machineId === null && !lane.treeRemoved && lane.tree.path !== '' ? lane.tree.path : project.dir;
    const lent = await lendDependencies(source, dir).catch(() => [] as readonly string[]);
    try {
      const commands: string[] = [];
      for (const check of checks) {
        const command = check ?? (await wholeSuiteCommand(dir, null));
        commands.push(command);
        const run = await runShell(command, dir, AbortSignal.timeout(VERIFY_TIMEOUT_MS));
        if (run.exitCode !== 0)
          return {
            passed: false,
            summary: `\`${command}\` ${run.exitCode === null ? 'did not finish' : `exited ${String(run.exitCode)}`} on ${short(commit)}:\n${tail(run.output, OUTPUT_LINES)}`,
          };
      }
      return {
        passed: true,
        summary: `${commands.map((command) => `\`${command}\``).join(', ')} passed on ${short(commit)}`,
      };
    } finally {
      await returnDependencies(lent);
      await lanes.git.dropSnapshot(dir).catch(() => undefined);
    }
  };
}

/** The app's own data folders: never "uncommitted work" of anyone (a session's scratch lives there). */
const dataFolders = (services: AppServices): readonly string[] => [
  ...new Set([services.config.PROJECT_FOLDER, services.config.APP_FOLDER]),
];

/**
 * The uncommitted paths of `dir` (a tree of the project), the app's data folders aside, root-relative (an untracked
 * folder ends with `/`); null: git could not say.
 */
export async function dirtyPaths(
  services: AppServices,
  git: CuckGitService,
  dir: string,
): Promise<readonly string[] | null> {
  try {
    const status = await git.runIn(dir, [
      'status',
      '--porcelain',
      '-z',
      '--untracked-files=normal',
      '--',
      '.',
      ...dataFolders(services).map((folder) => `:(exclude)${folder}`),
    ]);
    if (status.code !== 0) return null;
    const entries = status.stdout.split('\0');
    const paths: string[] = [];
    for (let at = 0; at < entries.length; at += 1) {
      const entry = entries[at] ?? '';
      if (entry.length < 4) continue;
      paths.push(entry.slice(3));
      // A rename or a copy names its source next.
      if (entry.startsWith('R') || entry.startsWith('C')) {
        at += 1;
        const source = entries[at];
        if (source !== undefined && source !== '') paths.push(source);
      }
    }
    return paths;
  } catch {
    return null;
  }
}

/** The uncommitted paths of `dirty` that are among `changed` (a folder path covers what is under it). */
export const inTheWay = (dirty: readonly string[], changed: readonly string[]): readonly string[] =>
  dirty.filter((path) => changed.some((file) => file === path || (path.endsWith('/') && file.startsWith(path))));

/** Whether `dir` (a tree of the project) has uncommitted changes, the app's data folders aside; null: git could not say. */
export async function treeDirty(services: AppServices, git: CuckGitService, dir: string): Promise<boolean | null> {
  try {
    const status = await git.runIn(dir, [
      'status',
      '--porcelain',
      '--untracked-files=normal',
      '--',
      '.',
      ...dataFolders(services).map((folder) => `:(exclude)${folder}`),
    ]);
    return status.code === 0 ? status.stdout.trim() !== '' : null;
  } catch {
    return null;
  }
}

interface ProjectMerge {
  readonly project: OpenProject;
  readonly lanes: LaneService;
  readonly integrator: Integrator;
}

export class MergeBack {
  readonly #services: AppServices;
  readonly #projects = new Map<string, Promise<ProjectMerge>>();
  readonly #runs = new Map<string, Promise<void>>();
  readonly #again = new Set<string>();
  /** Each lane's head when it was last marked ready: a chat's own lane is never sent again on the same head. */
  readonly #readyHeads = new Map<string, string>();
  #timer: ReturnType<typeof setInterval> | null = null;

  constructor(services: AppServices) {
    this.#services = services;
  }

  /** The background person (local mode: the one person) a run reads sessions and rooms as. */
  #principal(): Promise<Principal> {
    return localPrincipal(this.#services.db, this.#services.now());
  }

  #notes() {
    return laneWorkspacesOf(this.#services).mergeNotes;
  }

  /** The project's queue and integrator (one each, per app). */
  #of(project: OpenProject): Promise<ProjectMerge> {
    let found = this.#projects.get(project.id);
    if (found === undefined) {
      found = (async () => {
        const workspaces = laneWorkspacesOf(this.#services);
        const { lanes, store, git } = await workspaces.lanes(project);
        const queue = new MergeQueue({
          lanes,
          store,
          coordination: workspaces.coordination,
          gate: gateFor(this.#services, project, lanes),
          conflicts: new TrivialConflictPolicy(),
          hold: (lane) => this.#hold(project, git, lane),
          now: () => this.#services.now().getTime(),
        });
        const live = liveTurnsOf(this.#services);
        const integrator = new Integrator({
          projectId: project.id,
          lanes,
          store,
          coordination: workspaces.coordination,
          queue,
          personId: (await this.#principal()).userId,
          busy: (lane) => lane.workers.some((worker) => worker.kind !== 'person' && live.running(worker.id) !== null),
        });
        integrator.start();
        return { project, lanes, integrator };
      })();
      found.catch(() => this.#projects.delete(project.id));
      this.#projects.set(project.id, found);
    }
    return found;
  }

  /** What holds the base now (see the header): null when it may move. */
  async #hold(project: OpenProject, git: CuckGitService, lane: CuckLane): Promise<string | null> {
    const tree = (await git.listWorktrees()).find((candidate) => candidate.branch === lane.base);
    // Checked out nowhere: the ref moves alone, by compare-and-swap, under nobody's files.
    if (tree === undefined) return null;
    const principal = await this.#principal();
    const now = this.#services.now().getTime();
    const inFolder = (await peerSessions(this.#services, principal, project.id, '')).filter(
      (peer) => peer.lane === null,
    );
    const running = inFolder.find((peer) => peer.running);
    if (running !== undefined) return `a turn of ${quotedTitle(running.title)} is running in the project folder`;
    const dirty = await dirtyPaths(this.#services, git, tree.path);
    if (dirty === null) return 'git could not read the project folder';
    if (dirty.length === 0) return null;
    // Only uncommitted work the merge would touch holds it (see the header).
    const from = await git.mergeBase(lane.base, lane.branch).catch(() => null);
    const changed = from === null ? null : await git.changedFiles(from, lane.branch).catch(() => null);
    const blocking = changed === null ? dirty : inTheWay(dirty, changed);
    if (blocking.length === 0) return null;
    const shown =
      blocking.slice(0, 3).join(', ') + (blocking.length > 3 ? ` and ${String(blocking.length - 3)} more` : '');
    const who = inFolder.filter((peer) => activeRecently(peer, now)).sort((a, b) => b.activeAt - a.activeAt)[0];
    return who === undefined
      ? `the project folder has uncommitted changes to ${shown}`
      : `the project folder has uncommitted changes to ${shown} from ${quotedTitle(who.title)}`;
  }

  /**
   * Marks `laneId` of `project` ready and starts the project's queue (it runs on: the answer does not wait for it).
   * Refused (`LaneError`) for a lane that is not open, not on this machine, has uncommitted changes, or has nothing
   * ahead of its base. A lane already queued or being merged is answered as it is.
   */
  async markReady(project: OpenProject, laneId: string): Promise<CuckLane> {
    const { lanes } = await laneWorkspacesOf(this.#services).lanes(project);
    const lane = await lanes.get(laneId);
    if (lane.projectId !== project.id) throw new LaneError('not_found', 'no such lane');
    if (!OPEN_STATUSES.has(lane.status)) throw new LaneError('closed', `the lane is ${lane.status}`);
    if (lane.status === 'ready' || lane.status === 'merging') return lane;
    if (lane.tree.machineId !== null || lane.treeRemoved || lane.tree.path === '')
      throw new LaneError('invalid', 'the lane’s tree is not on this machine');
    const dirty = await treeDirty(this.#services, lanes.git, lane.tree.path);
    if (dirty !== false)
      throw new LaneError(
        'invalid',
        dirty === null
          ? 'git could not read the lane’s tree'
          : `the lane has uncommitted changes: commit them on ${lane.branch} first (Merge back merges what is committed)`,
      );
    const counts = await lanes.git.aheadBehind(lane.branch, lane.base).catch(() => null);
    if (counts?.ahead === 0)
      throw new LaneError('invalid', `nothing to merge: ${lane.branch} has no commits ahead of ${lane.base}`);
    const head = await lanes.git.resolve(lane.branch).catch(() => null);
    const ready = await lanes.update(laneId, (current) => {
      if (!OPEN_STATUSES.has(current.status)) throw new LaneError('closed', 'the lane is closed');
      return { ...current, status: 'ready' };
    });
    if (head !== null) this.#readyHeads.set(laneId, head);
    this.#notes().delete(laneId);
    void this.kick(project);
    return ready;
  }

  /** Runs `project`'s queue now, or once more after the run in progress. Resolves when the runs have ended. */
  kick(project: OpenProject): Promise<void> {
    const running = this.#runs.get(project.id);
    if (running !== undefined) {
      this.#again.add(project.id);
      return running;
    }
    const run = this.#loop(project).finally(() => this.#runs.delete(project.id));
    this.#runs.set(project.id, run);
    return run;
  }

  /** Whether `projectId`'s queue is running now. */
  running(projectId: string): Promise<void> | null {
    return this.#runs.get(projectId) ?? null;
  }

  async #loop(project: OpenProject): Promise<void> {
    let stale = 0;
    for (;;) {
      this.#again.delete(project.id);
      let outcomes: readonly MergeOutcome[] = [];
      try {
        const merge = await this.#of(project);
        outcomes = (await merge.integrator.run()).outcomes;
        for (const outcome of outcomes) await this.#told(merge, outcome);
      } catch (error) {
        this.#services.log.warn({ err: error, projectId: project.id }, 'lanes: the merge queue run failed');
      }
      if (outcomes.some((outcome) => outcome.kind === 'stale') && stale < STALE_RETRIES) {
        stale += 1;
        continue;
      }
      if (!this.#again.has(project.id)) return;
    }
  }

  /** What an outcome tells whom (see the header), and the note the lanes view shows. */
  async #told(merge: ProjectMerge, outcome: MergeOutcome): Promise<void> {
    if (outcome.kind === 'idle' || outcome.kind === 'stale') return;
    const notes = this.#notes();
    const at = this.#services.now().getTime();
    const lane = await merge.lanes.get(outcome.laneId);
    switch (outcome.kind) {
      case 'held':
        notes.set(lane.id, { state: 'waiting', reason: outcome.why, files: [], commit: null, at });
        return;
      case 'conflict':
        notes.set(lane.id, {
          state: 'conflict',
          reason: `${outcome.files.length === 0 ? 'its merge' : outcome.files.join(', ')} conflicts with ${lane.base}`,
          files: outcome.files,
          commit: null,
          at,
        });
        this.#tellUnregistered(
          lane,
          `"${lane.title}" does not merge onto ${lane.base}: real conflicts in ${outcome.files.join(', ') || 'its merge'}. Merge or rebase ${lane.base} into ${lane.branch}, resolve them, check again and mark the lane ready again.`,
        );
        return;
      case 'error':
        notes.set(lane.id, { state: 'failed', reason: outcome.message, files: [], commit: null, at });
        this.#tellUnregistered(
          lane,
          `"${lane.title}" could not be merged onto ${lane.base}: ${outcome.message}. ${lane.base} did not move; mark the lane ready again to retry.`,
        );
        return;
      case 'red':
        notes.set(lane.id, { state: 'failed', reason: outcome.summary, files: [], commit: null, at });
        this.#tellUnregistered(
          lane,
          `The merge gate failed for "${lane.title}": ${outcome.summary}. ${lane.base} did not move; fix it on ${lane.branch} and mark the lane ready again.`,
        );
        return;
      case 'merged':
        notes.set(lane.id, { state: 'merged', reason: null, files: [], commit: outcome.commit, at });
        await this.#merged(merge, lane, outcome);
        return;
    }
  }

  /** The queue tells a lane's agents through the directory; a session not registered on the lane is told directly. */
  #tellUnregistered(lane: CuckLane, text: string): void {
    const { coordination } = laneWorkspacesOf(this.#services);
    for (const worker of lane.workers)
      if (worker.kind !== 'person' && coordination.agent(worker.id)?.laneId !== lane.id)
        coordination.deliverEvent(worker.id, { source: 'queue', laneId: lane.id, text });
  }

  async #merged(
    merge: ProjectMerge,
    lane: CuckLane,
    outcome: Extract<MergeOutcome, { kind: 'merged' }>,
  ): Promise<void> {
    const { coordination } = laneWorkspacesOf(this.#services);
    const resolved =
      outcome.resolved.length === 0
        ? ''
        : ` Hunks that needed no judgement were resolved by the integrator (${outcome.resolved.join(', ')}).`;
    for (const worker of lane.workers)
      if (worker.kind !== 'person')
        coordination.deliverEvent(worker.id, {
          source: 'queue',
          laneId: lane.id,
          text: `Your lane "${lane.title}" (${lane.branch}) was merged into ${lane.base} at ${short(outcome.commit)}.${resolved} Stop changing its worktree: your next turn starts again from ${lane.base}, in the project folder (or in a fresh lane when the project gives every chat its own).`,
        });
    const principal = await this.#principal();
    // The sessions working in the folder: the folder's files moved under them (it was clean and nobody's turn ran).
    const inFolder = (await peerSessions(this.#services, principal, merge.project.id, '')).filter(
      (peer) => peer.lane === null && !lane.workers.some((worker) => worker.id === peer.id),
    );
    for (const peer of inFolder)
      coordination.deliverEvent(peer.id, {
        source: 'queue',
        laneId: null,
        text: `${lane.base} moved to ${short(outcome.commit)} (merged "${lane.title}"); the project folder's files are now at ${short(outcome.commit)}.`,
      });
    const author = lane.workers.find((worker) => worker.kind === 'session');
    if (author === undefined) return;
    try {
      await withTenant(this.#services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
        roomServiceOver(this.#services, db).post(
          projectRoom(merge.project.id, merge.project.place.orgId),
          {
            kind: 'agent',
            sessionId: author.id,
            name: agentNameOf({ id: author.id, title: lane.title }),
            personId: principal.userId,
          },
          {
            kind: 'text',
            text: `Merged ${lane.branch} into ${lane.base} at ${short(outcome.commit)} ("${lane.title}"); ${lane.base} moved from ${short(outcome.from)}.${resolved}`,
          },
        ),
      );
    } catch (error) {
      this.#services.log.warn({ err: error, laneId: lane.id }, 'lanes: a merge was not said in the room');
    }
  }

  /**
   * A turn in `projectId` ended (of `sessionId`, when known): that chat's own lane merges itself back when it has
   * committed work to give (see the header), and the lanes waiting on the folder are tried again.
   */
  turnEnded(projectId: string, sessionId?: string): void {
    void (async () => {
      if (sessionId !== undefined) await this.#mergeItself(projectId, sessionId);
      await this.#retry([projectId]);
    })().catch((error: unknown) => {
      this.#services.log.warn({ err: error, projectId }, 'lanes: waiting lanes were not tried again');
    });
  }

  /** The project as the background person opens it, or null. */
  async #project(projectId: string): Promise<OpenProject | null> {
    const principal = await this.#principal();
    return withTenant(this.#services.db, { userId: principal.userId, orgId: principal.org?.id ?? null }, (db) =>
      openForCode(db, this.#services, principal, projectId, 'read'),
    ).catch(() => null);
  }

  /** `sessionId`'s own lane, marked ready when its turn left committed work on a new head and a clean tree. */
  async #mergeItself(projectId: string, sessionId: string): Promise<void> {
    const workspaces = laneWorkspacesOf(this.#services);
    const lane = await workspaces.laneOfSession(projectId, sessionId);
    if (lane === null || !mergesItself(lane) || (lane.status !== 'active' && lane.status !== 'testing')) return;
    if (lane.tree.machineId !== null || lane.treeRemoved || lane.tree.path === '') return;
    const project = await this.#project(projectId);
    if (project === null) return;
    const { lanes } = await workspaces.lanes(project);
    const head = await lanes.git.resolve(lane.branch).catch(() => null);
    if (head === null || this.#readyHeads.get(lane.id) === head) return;
    if ((await treeDirty(this.#services, lanes.git, lane.tree.path)) !== false) return;
    const counts = await lanes.git.aheadBehind(lane.branch, lane.base).catch(() => null);
    if (counts === null || counts.ahead === 0) return;
    await this.markReady(project, lane.id).catch((error: unknown) => {
      if (!(error instanceof LaneError)) throw error;
    });
  }

  /**
   * Discard (the person, from the lane's card or the Lanes panel): `laneId` ends without merging. Its branch and its
   * commits stay; its tree goes with the hourly cleanup a day later; its chat is told and works in the project's
   * folder from its next turn. Refused for a lane being merged, merged already, or whose chat's turn is running.
   */
  async discard(project: OpenProject, laneId: string): Promise<CuckLane> {
    const { lanes } = await laneWorkspacesOf(this.#services).lanes(project);
    const lane = await lanes.get(laneId);
    if (lane.projectId !== project.id) throw new LaneError('not_found', 'no such lane');
    if (lane.status === 'abandoned') return lane;
    if (lane.status === 'merged') throw new LaneError('closed', 'the lane is merged already');
    if (lane.status === 'merging')
      throw new LaneError('invalid', 'the lane is being merged right now; try again in a moment');
    const live = liveTurnsOf(this.#services);
    if (lane.workers.some((worker) => worker.kind !== 'person' && live.running(worker.id) !== null))
      throw new LaneError('invalid', 'its chat is answering now; discard the lane once the reply has ended');
    const ended = await lanes.abandon(laneId);
    this.#notes().delete(laneId);
    this.#readyHeads.delete(laneId);
    const { coordination } = laneWorkspacesOf(this.#services);
    for (const worker of lane.workers)
      if (worker.kind !== 'person')
        coordination.deliverEvent(worker.id, {
          source: 'queue',
          laneId: lane.id,
          text: `Your lane "${lane.title}" (${lane.branch}) was discarded by the person: nothing of it was merged into ${lane.base}. Stop changing its worktree; your next turn works in the project folder on ${lane.base}.`,
        });
    return ended;
  }

  /** Tries the waiting (and queued) lanes of `projectIds` (every project with one when absent). */
  async #retry(projectIds?: readonly string[]): Promise<void> {
    const workspaces = laneWorkspacesOf(this.#services);
    const lanes = [...workspaces.store.waitingOrReady(), ...workspaces.store.merging()].filter(
      (lane) => projectIds === undefined || projectIds.includes(lane.projectId),
    );
    if (lanes.length === 0) return;
    const principal = await this.#principal();
    for (const projectId of new Set(lanes.map((lane) => lane.projectId))) {
      if (this.#runs.has(projectId)) {
        this.#again.add(projectId);
        continue;
      }
      let project: OpenProject;
      try {
        project = await withTenant(
          this.#services.db,
          { userId: principal.userId, orgId: principal.org?.id ?? null },
          (db) => openForCode(db, this.#services, principal, projectId, 'read'),
        );
      } catch {
        continue;
      }
      const { lanes: service } = await workspaces.lanes(project);
      for (const lane of lanes.filter(
        (candidate) => candidate.projectId === projectId && candidate.status === 'waiting',
      ))
        await service
          .update(lane.id, (current) => (current.status === 'waiting' ? { ...current, status: 'ready' } : current))
          .catch(() => undefined);
      void this.kick(project);
    }
  }

  /** The retries every `RETRY_EVERY_MS` (the lanes module starts them when the app is ready). */
  start(): void {
    if (this.#timer !== null) return;
    this.#timer = setInterval(() => {
      void this.#retry().catch((error: unknown) => {
        this.#services.log.warn({ err: error }, 'lanes: waiting lanes were not tried again');
      });
    }, RETRY_EVERY_MS);
    this.#timer.unref();
  }

  /** Stops the retries and waits for the runs in progress. */
  async stop(): Promise<void> {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
    await Promise.allSettled([...this.#runs.values()]);
    for (const merge of this.#projects.values())
      void merge.then(
        (found) => {
          found.integrator.stop();
        },
        () => undefined,
      );
  }
}

const instances = new WeakMap<AppServices, MergeBack>();

export function mergeBackOf(services: AppServices): MergeBack {
  let found = instances.get(services);
  if (found === undefined) {
    found = new MergeBack(services);
    instances.set(services, found);
  }
  return found;
}
