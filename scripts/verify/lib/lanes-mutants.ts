/**
 * verify-lanes' mutants: each weakens ONE rule, and its check (./lanes-checks.ts) must fail against it.
 * A check that still passes against its mutant proves nothing, and the verify fails.
 */
import type { Worktree } from '../../../packages/agent-runtime/src/ports.ts';
import type { LedgerContext } from '../../../packages/agent-runtime/src/types.ts';
import {
  CoordinationService,
  type AgentEntry,
  type Actor,
  type SessionAction,
} from '../../../server/features/coordination/service.ts';
import { CuckGitService } from '../../../server/features/git/service.ts';
import { MergeQueue } from '../../../server/features/lanes/queue.ts';
import { LaneService } from '../../../server/features/lanes/service.ts';
import type { CuckLane } from '../../../server/features/lanes/store.ts';
import { TestJobService } from '../../../server/features/test-runs/service.ts';
import type { TestRunOutput } from '../../../packages/tool-host/src/protocol/tools.ts';
import { git, REAL, type Implementations } from './lanes-fixture.ts';
import type { CheckName } from './lanes-checks.ts';

/** Every lane after the first works in the FIRST lane's tree (one shared tree and index). */
class SharedTreeGit extends CuckGitService {
  #first: Worktree | null = null;
  override async addWorktree(request: {
    readonly branch: string;
    readonly base: string;
    readonly ledger: LedgerContext;
  }): Promise<Worktree> {
    if (this.#first === null) {
      this.#first = await super.addWorktree(request);
      return this.#first;
    }
    git(this.#first.path, 'branch', request.branch, request.base);
    return { ...this.#first, branch: request.branch };
  }
}

/** Never marks a result stale. */
class NeverStaleTests extends TestJobService {
  protected override isStale(): boolean {
    return false;
  }
}

/** Forgets its cache: an unchanged tree runs again (the staleness check also asserts the cache hit). */
class NoCacheTests extends TestJobService {
  protected override cacheLookup(): TestRunOutput | undefined {
    return undefined;
  }
}

/** Lets the base move on any gate verdict. */
class AnyVerdictQueue extends MergeQueue {
  protected override accept(): boolean {
    return true;
  }
}

/** Tells only the lane whose claim was edited, not the editor. */
class OneSidedLanes extends LaneService {
  protected override flag(editor: CuckLane, other: CuckLane, file: string): void {
    this.coordination.notifyLane(other.id, 'lanes', `Lane "${editor.title}" edited ${file}, which you claim.`);
  }
}

/** Lets an agent act for another session when its message asked. */
class AgentsAuthorize extends CoordinationService {
  override authorize(action: SessionAction, target: string, actor: Actor): void {
    if (actor.kind === 'agent') return;
    super.authorize(action, target, actor);
  }
}

/** No chatter guard. */
class NoChatterGuard extends CoordinationService {
  protected override guard(_from: AgentEntry, _to: AgentEntry): void {
    // Never trips.
  }
}

export interface Mutant {
  readonly name: string;
  readonly check: CheckName;
  readonly impl: Implementations;
}

export const MUTANTS: readonly Mutant[] = [
  { name: 'one shared tree for every lane', check: 'isolation', impl: { ...REAL, Git: SharedTreeGit } },
  { name: 'results never stale', check: 'staleResult', impl: { ...REAL, Tests: NeverStaleTests } },
  { name: 'no test cache', check: 'staleResult', impl: { ...REAL, Tests: NoCacheTests } },
  { name: 'the base moves on any verdict', check: 'redGate', impl: { ...REAL, Queue: AnyVerdictQueue } },
  { name: 'agents act for other sessions', check: 'peersInform', impl: { ...REAL, Coordination: AgentsAuthorize } },
  { name: 'no chatter guard', check: 'chatter', impl: { ...REAL, Coordination: NoChatterGuard } },
  { name: 'only the claiming lane is told', check: 'claimFlag', impl: { ...REAL, Lanes: OneSidedLanes } },
];
