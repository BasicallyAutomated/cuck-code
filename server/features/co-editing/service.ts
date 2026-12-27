/**
 * Co-editing for a project (A4g.9): the shared copies by tree and path, who may join one (the supervisor's sharing
 * policy, ./sharing-policy.ts), and the write guard every direct path consults (./guard.ts): while a file is shared,
 * its shared copy is the ONLY way it reaches the disk or a commit.
 *
 *   const coEdit = new CoEditService({ now, project: (id, space) => ({ root, disk, git, checks }) });
 *   coEdit.share(plan)                         the supervisor's split: 2–3 agents of one feature per file
 *   coEdit.open(projectId, path, agent, space)  an agent joins (refused: a 4th, or another feature)
 *   coEdit.isShared(projectId, path, space)     the guard's question
 *   coEdit.leaveEverywhere(agentId)            an agent's run ended or it was stopped: it leaves every copy
 *
 * A copy belongs to ONE tree (its `space`): `MAIN_SPACE` is the project's own folder, any other space is the folder of
 * a lane's worktree. A copy is written and committed in its own tree only, and the guard asks per tree, so a file in a
 * lane's worktree is never routed to the project folder's copy (backlog shared-file-write-not-on-disk).
 *
 * A slot is held only by an agent still there (backlog shared-file-stale-slots-wedge): one whose run ended leaves
 * (`leaveEverywhere`), and one with no call on the copy for `MEMBER_IDLE_MS` and no live claim has gone. A copy nobody
 * is on ends: its unwritten edits are written to its tree first, then the disk is the file again.
 */
import type { AnchorStrategy, ClaimRecord } from './claims.ts';
import type { CoEditCheckPort } from './checks.ts';
import type { CoEditDiskPort, CoEditGitPort } from './ports.ts';
import { SharedFile, type Broadcast, type FileChange } from './shared-file.ts';
import type { SharedText } from './text.ts';
import { admit, planSharing, type PlanPart, type SharingPlan } from './sharing-policy.ts';
import { CoEditError } from './types.ts';

export interface CoEditProject {
  readonly root: string;
  readonly disk: CoEditDiskPort;
  readonly git: CoEditGitPort | null;
  readonly checks: CoEditCheckPort | null;
}

export interface CoEditAgent {
  readonly id: string;
  readonly name: string;
  readonly featureId: string;
}

/** The project's own folder; every other space is the folder of a lane's worktree. */
export const MAIN_SPACE = '';

/**
 * An agent with no call on a copy for this long, and no live claim, has gone without leaving (a crashed run, a chat
 * that moved on): it no longer holds a slot. A claim is renewed by its edits, so an agent at work keeps its slot.
 */
export const MEMBER_IDLE_MS = 10 * 60_000;

export interface CoEditServiceOptions {
  readonly now: () => number;
  /** The disk, git and checks of one tree of the project (`space`: `MAIN_SPACE`, or a lane worktree's folder). */
  readonly project: (projectId: string, space: string) => CoEditProject | Promise<CoEditProject>;
  /** Test seams for the proof's mutants; the real rules by default. */
  readonly strategy?: AnchorStrategy;
  readonly isExpired?: (claim: ClaimRecord, now: number) => boolean;
  readonly broadcast?: Broadcast;
  readonly admit?: typeof admit;
  readonly textOf?: (initial: string) => SharedText;
  /** Something about a shared copy changed (the people on it should look again): `actor` caused it, null if time did. */
  readonly changed?: (
    file: { readonly projectId: string; readonly path: string },
    change: FileChange,
    actor: string | null,
  ) => void;
}

/** What the supervisor calls (its hook is one line: `coEdit.share(planSharing-ready parts)`). */
export interface CoEditSharingPort {
  /** Groups a split plan's parts by file; each group's agents may open the file (and nobody else of the feature beyond 3). */
  share(projectId: string, parts: readonly PlanPart[], space?: string): SharingPlan;
}

const normalize = (file: string): string => {
  const clean = file.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (clean === '' || clean.split('/').includes('..'))
    throw new CoEditError('out_of_range', `not a file inside the project: ${file}`);
  return clean;
};

/** A copy's key within its project: its tree and its path. */
const keyOf = (space: string, path: string): string => `${space}\u0000${path}`;
const spaceOfKey = (key: string): string => key.slice(0, key.indexOf('\u0000'));

interface PlannedShare {
  readonly featureId: string;
  readonly agents: readonly string[];
}

export class CoEditService implements CoEditSharingPort {
  readonly #o: CoEditServiceOptions;
  /** projectId → (space, path) → the copy. */
  readonly #files = new Map<string, Map<string, SharedFile>>();
  readonly #opening = new Map<string, Promise<SharedFile>>();
  /** projectId → (space, path) → the feature and agents the supervisor put on it. */
  readonly #plans = new Map<string, Map<string, PlannedShare>>();
  /** Copies nobody is on, being written before they end. */
  readonly #ending = new Map<SharedFile, Promise<void>>();

  constructor(options: CoEditServiceOptions) {
    this.#o = options;
  }

  share(projectId: string, parts: readonly PlanPart[], space: string = MAIN_SPACE): SharingPlan {
    const plan = planSharing(parts);
    const byPath = this.#plans.get(projectId) ?? new Map<string, PlannedShare>();
    for (const group of plan.groups)
      byPath.set(keyOf(space, normalize(group.path)), { featureId: group.featureId, agents: group.agents });
    this.#plans.set(projectId, byPath);
    return plan;
  }

  /** The shared copy of `path` in the tree `space`, if one is open. */
  get(projectId: string, path: string, space: string = MAIN_SPACE): SharedFile | null {
    return this.#files.get(projectId)?.get(keyOf(space, normalize(path))) ?? null;
  }

  /** The copy of `path` a person asks for: the project folder's, else a lane worktree's. */
  find(projectId: string, path: string): SharedFile | null {
    const clean = normalize(path);
    return this.get(projectId, clean) ?? this.list(projectId).find((file) => file.path === clean) ?? null;
  }

  /** Every copy of the project, in every tree. */
  list(projectId: string): readonly SharedFile[] {
    return [...(this.#files.get(projectId)?.values() ?? [])].sort(
      (a, b) => a.path.localeCompare(b.path) || a.root.localeCompare(b.root),
    );
  }

  /** Whether a direct write or commit of `path` in the tree `space` must be refused (the shared copy owns it). */
  isShared(projectId: string, path: string, space: string = MAIN_SPACE): boolean {
    let key: string;
    try {
      key = keyOf(space, normalize(path));
    } catch {
      return false;
    }
    const file = this.#files.get(projectId)?.get(key);
    if (file === undefined) return false;
    void this.#evictIdle(projectId, key, file);
    return this.#files.get(projectId)?.get(key) === file;
  }

  /** The paths of `projectId` shared now in the tree `space`. */
  sharedPaths(projectId: string, space: string = MAIN_SPACE): readonly string[] {
    return [...(this.#files.get(projectId)?.entries() ?? [])]
      .filter(([key]) => spaceOfKey(key) === space)
      .filter(([key, file]) => {
        void this.#evictIdle(projectId, key, file);
        return this.#files.get(projectId)?.get(key) === file;
      })
      .map(([, file]) => file.path);
  }

  /**
   * Lets go of the agents on `projectId`'s copies in `space` that have gone (idle, no claim), and ends every copy
   * nobody is on once its unwritten edits are written: the guard waits for this before it answers.
   */
  async sweep(projectId: string, space: string = MAIN_SPACE): Promise<void> {
    await Promise.all(
      [...(this.#files.get(projectId)?.entries() ?? [])]
        .filter(([key]) => spaceOfKey(key) === space)
        .map(([key, file]) => this.#evictIdle(projectId, key, file)),
    );
  }

  /**
   * `agentId` has ended (its run finished, or it was stopped or closed): it leaves every copy it is on, in every
   * project and tree, and no plan keeps a place for it. A copy it was the last one on ends.
   */
  async leaveEverywhere(agentId: string): Promise<void> {
    const ending: Promise<void>[] = [];
    for (const [projectId, files] of this.#files) {
      for (const [key, file] of files) {
        if (!file.agents().includes(agentId)) continue;
        file.leave(agentId);
        ending.push(this.#endIfEmpty(projectId, key, file, agentId));
      }
    }
    for (const plans of this.#plans.values()) {
      for (const [key, planned] of plans) {
        if (planned.agents.includes(agentId))
          plans.set(key, { ...planned, agents: planned.agents.filter((id) => id !== agentId) });
      }
    }
    await Promise.all(ending);
  }

  #overlay(projectId: string, space: string): ReadonlyMap<string, string> {
    return new Map(
      [...(this.#files.get(projectId) ?? new Map<string, SharedFile>())]
        .filter(([key]) => spaceOfKey(key) === space)
        .map(([, f]) => [f.path, f.text]),
    );
  }

  async #create(projectId: string, space: string, path: string, featureId: string): Promise<SharedFile> {
    const project = await this.#o.project(projectId, space);
    const initial = await project.disk.read(path);
    const file = new SharedFile({
      projectId,
      path,
      featureId,
      root: project.root,
      initial,
      disk: project.disk,
      git: project.git,
      checks: project.checks,
      overlay: () => this.#overlay(projectId, space),
      now: this.#o.now,
      ...(this.#o.strategy === undefined ? {} : { strategy: this.#o.strategy }),
      ...(this.#o.isExpired === undefined ? {} : { isExpired: this.#o.isExpired }),
      ...(this.#o.broadcast === undefined ? {} : { broadcast: this.#o.broadcast }),
      ...(this.#o.textOf === undefined ? {} : { textOf: this.#o.textOf }),
      ...(this.#o.changed === undefined
        ? {}
        : {
            changed: (change: FileChange, actor: string | null) =>
              this.#o.changed?.({ projectId, path }, change, actor),
          }),
    });
    const files = this.#files.get(projectId) ?? new Map<string, SharedFile>();
    files.set(keyOf(space, path), file);
    this.#files.set(projectId, files);
    return file;
  }

  /**
   * Joins `agent` to the shared copy of `path` in its tree `space`, opening it from that tree's disk if nobody has.
   * Agents that have gone (idle, no claim) are let go first. Refused when the supervisor's policy says no: a fourth
   * agent (`too_many`), an agent of another feature (`other_feature`), or, on a file the supervisor planned for named
   * agents, one it did not name once the group is full.
   */
  async open(projectId: string, rawPath: string, agent: CoEditAgent, space: string = MAIN_SPACE): Promise<SharedFile> {
    const path = normalize(rawPath);
    const key = keyOf(space, path);
    const file = await this.#copyOf(
      projectId,
      space,
      path,
      this.#plans.get(projectId)?.get(key)?.featureId ?? agent.featureId,
    );
    this.#letGo(
      projectId,
      key,
      file,
      file.idleAgents(MEMBER_IDLE_MS).filter((id) => id !== agent.id),
    );
    const planned = this.#plans.get(projectId)?.get(key) ?? null;
    file.adoptFeature(agent.featureId);
    const reserved =
      planned === null ? [] : planned.agents.filter((id) => id !== agent.id && !file.agents().includes(id));
    const verdict = (this.#o.admit ?? admit)(
      { featureId: file.featureId, agents: [...file.agents(), ...reserved] },
      agent.featureId,
      agent.id,
    );
    if (!verdict.ok) {
      void this.#endIfEmpty(projectId, key, file, null, true);
      throw new CoEditError(verdict.reason, verdict.message);
    }
    file.join(agent.id, agent.name);
    return file;
  }

  /** The shared copy of `path`, opened from the disk when nobody has (a person's way in; agents use `open`). */
  async openForPeople(projectId: string, rawPath: string): Promise<SharedFile> {
    return this.#copyOf(projectId, MAIN_SPACE, normalize(rawPath), '');
  }

  async #copyOf(projectId: string, space: string, path: string, featureId: string): Promise<SharedFile> {
    const found = this.#files.get(projectId)?.get(keyOf(space, path));
    if (found !== undefined) return found;
    const key = `${projectId}\u0000${keyOf(space, path)}`;
    let opening = this.#opening.get(key);
    if (opening === undefined) {
      opening = this.#create(projectId, space, path, featureId);
      this.#opening.set(key, opening);
      void opening.finally(() => this.#opening.delete(key)).catch(() => undefined);
    }
    return opening;
  }

  /** The agent leaves; the last one out ends the copy once its edits are written. */
  async leave(projectId: string, path: string, agentId: string, space: string = MAIN_SPACE): Promise<void> {
    const key = keyOf(space, normalize(path));
    const file = this.#files.get(projectId)?.get(key);
    if (file === undefined) return;
    file.leave(agentId);
    await this.#endIfEmpty(projectId, key, file, agentId);
  }

  /** A person leaves the copy (or stops calling in: ./people-api.ts sweeps them); the last one out ends it. */
  async leavePerson(projectId: string, path: string, personId: string): Promise<void> {
    const key = keyOf(MAIN_SPACE, normalize(path));
    const file = this.#files.get(projectId)?.get(key);
    if (file === undefined) return;
    file.leavePerson(personId);
    await this.#endIfEmpty(projectId, key, file, personId);
  }

  /** Takes `gone` off the copy and off its plan. */
  #letGo(projectId: string, key: string, file: SharedFile, gone: readonly string[]): void {
    if (gone.length === 0) return;
    for (const agentId of gone) file.leave(agentId);
    const plans = this.#plans.get(projectId);
    const planned = plans?.get(key);
    if (planned !== undefined)
      plans?.set(key, { ...planned, agents: planned.agents.filter((id) => !gone.includes(id)) });
  }

  /** Lets go of the copy's agents that have gone; ends the copy if nobody is left. */
  #evictIdle(projectId: string, key: string, file: SharedFile): Promise<void> {
    this.#letGo(projectId, key, file, file.idleAgents(MEMBER_IDLE_MS));
    return this.#endIfEmpty(projectId, key, file, null);
  }

  /**
   * Nobody on it: the copy ends, and the disk is the file again. Its unwritten edits are written to its tree first
   * (never lost with the copy); if that write fails (the file changed on disk meanwhile) the disk's text stands.
   * Someone who joins while it is written keeps it; a copy nobody has joined yet is still being opened (`opened`: its
   * opener was refused, so it ends too).
   */
  #endIfEmpty(projectId: string, key: string, file: SharedFile, author: string | null, opened = false): Promise<void> {
    const empty = (): boolean => file.agents().length === 0 && file.people().length === 0;
    if (!empty() || (!file.visited && !opened)) return Promise.resolve();
    const drop = (): void => {
      const files = this.#files.get(projectId);
      if (files?.get(key) === file && empty()) files.delete(key);
    };
    const view = file.view();
    if (view.writtenRevision === view.revision) {
      drop();
      return Promise.resolve();
    }
    let ending = this.#ending.get(file);
    if (ending === undefined) {
      ending = file
        .flush(author ?? '')
        .then(
          () => undefined,
          () => undefined,
        )
        .then(() => {
          this.#ending.delete(file);
          drop();
        });
      this.#ending.set(file, ending);
    }
    return ending;
  }
}
