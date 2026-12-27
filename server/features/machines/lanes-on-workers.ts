/**
 * Lanes on workers (A3.13; DESIGN § Machines, phase 3: "lanes on workers: a clone that pushes its branch back";
 * § Worktrees › Where the repository lives). A lane's tree can live on a paired worker instead of the hub: the lease's
 * worker clones the lane's branch into a folder of its own (protocol 1.3 `lane.clone`), its session works and commits
 * there, and the branch comes back with `lane.push` — the explicit collect, through `CuckGitService.collect` (the
 * single sink: only that branch, fast-forward from what the hub holds, every commit's rules and the secret scan).
 *
 * Who may do what:
 *  - only the lease's holder places a lane on it or pushes through it (./sync.ts checks the holder, audits each step
 *    as `lane.clone` / `lane.push` before it is sent);
 *  - a lease pushes only the lanes placed on IT: pushing another lane's branch through a lease that does not hold
 *    that lane is refused here, and the worker refuses an order naming a branch its lane folder was not cloned for;
 *  - the push moves the branch from what the hub holds NOW (compare-and-swap), so a hub-side change since is `stale`,
 *    never overwritten.
 * The lane record says where its tree is (`tree.machineId`, `tree.leaseId`, `tree.path` = the worker folder's name),
 * and the lanes view shows it with its ahead/behind from the hub's copy of the branch.
 */
import type { Collected } from '../git/service.ts';
import type { LaneService } from '../lanes/service.ts';
import { OPEN_STATUSES, type CuckLane } from '../lanes/store.ts';
import { MachineRefusal, type Actor, type MachinesService } from './service.ts';
import type { MachineSync } from './sync.ts';

/** The worker folder a lane's tree takes (a NAME under the session's `<data folder>/lanes/`). */
export const laneFolder = (laneId: string): string => `lane-${laneId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40)}`;

export class LanesOnWorkers {
  readonly #machines: MachinesService;
  readonly #sync: MachineSync;

  constructor(options: { readonly machines: MachinesService; readonly sync: MachineSync }) {
    this.#machines = options.machines;
    this.#sync = options.sync;
  }

  #live(leaseId: string) {
    const live = this.#machines.liveLease(leaseId);
    if (live === undefined) throw new MachineRefusal('not_found', 'No such open lease.');
    return live;
  }

  /**
   * Places an open lane on the lease's worker: its folder becomes a clone of the lane's branch at the hub's commit,
   * and the lane record moves there. A lane already on a worker is refused (one tree per lane).
   */
  async place(actor: Actor, leaseId: string, lanes: LaneService, laneId: string): Promise<CuckLane> {
    const lane = await lanes.get(laneId);
    if (!OPEN_STATUSES.has(lane.status)) throw new MachineRefusal('forbidden', 'The lane is closed.');
    if (lane.tree.machineId !== null) throw new MachineRefusal('forbidden', 'The lane already lives on a machine.');
    const { lease, link } = this.#live(leaseId);
    const folder = laneFolder(lane.id);
    await this.#sync.cloneTo(actor, leaseId, { git: lanes.git, branch: lane.branch }, 'lane.clone', (order, bytes) => {
      const clone = {
        type: 'lane.clone' as const,
        laneId: lane.id,
        path: order.path,
        token: order.token,
        branch: order.branch,
        folder,
        base: lane.baseCommit,
        head: order.head,
        size: order.size,
        sha256: order.sha256,
      };
      // A relayed lease (L.20): the bundle rides the connection.
      return bytes === null ? link.lane(leaseId, clone) : link.laneInFrames(leaseId, clone, bytes);
    });
    return lanes.update(lane.id, (current) => ({
      ...current,
      tree: { path: folder, machineId: lease.machineId, leaseId: lease.id },
    }));
  }

  /**
   * Pushes the lane's branch back from the lease's worker. Refused unless THIS lease holds the lane; the branch moves
   * only from the hub's current commit of it.
   */
  async push(actor: Actor, leaseId: string, lanes: LaneService, laneId: string): Promise<Collected> {
    const lane = await lanes.get(laneId);
    const { lease, link } = this.#live(leaseId);
    if (lane.tree.machineId !== lease.machineId || lane.tree.leaseId !== lease.id)
      throw new MachineRefusal('forbidden', 'This lease does not hold that lane; a lease pushes only its own lanes.');
    if (!OPEN_STATUSES.has(lane.status)) throw new MachineRefusal('forbidden', 'The lane is closed.');
    const base = await lanes.git.resolve(`refs/heads/${lane.branch}`);
    if (base === null) throw new MachineRefusal('not_found', `The hub has no branch ${lane.branch}.`);
    return this.#sync.collectFrom(
      actor,
      leaseId,
      { git: lanes.git, branch: lane.branch, base },
      'lane.push',
      (order, bytes) => {
        const pushed = {
          type: 'lane.push' as const,
          laneId: lane.id,
          path: order.path,
          token: order.token,
          branch: order.branch,
          base: order.base,
          maxBytes: order.maxBytes,
        };
        return bytes === null ? link.lane(leaseId, pushed) : link.laneInFrames(leaseId, pushed, bytes);
      },
    );
  }
}
