/**
 * The state of one shared live copy (A4g.9, A4g.10; docs/architecture/co-editing.md): the text, the region claims, the
 * agents with their inboxes, the people with their cursors, the checks queue, and `apply`, the ONE place the text
 * changes (an agent's edit and a person's alike). ./shared-file.ts adds what only agents do (claims, edits through
 * them) and the copy's disk and git.
 *
 *  - An edit names the revision it was written against and is rebased onto the text as it is (./text.ts); it must
 *    lie inside one of the agent's own live claims and outside everyone else's (./claims.ts).
 *  - After every applied edit the checks run (one at a time; edits that land while one runs are answered by the
 *    next run, which `covers` them) and the result goes to EVERY agent on the file (`broadcast`).
 *  - Events wait in each agent's inbox until its next step drains them.
 */
import type { AnchorStrategy, ClaimRecord } from './claims.ts';
import { RegionClaims } from './claims.ts';
import type { CoEditCheckPort, CoEditCheckResult } from './checks.ts';
import { CheckQueue } from './check-queue.ts';
import type { CoEditDiskPort, CoEditGitPort } from './ports.ts';
import { claimViewOf } from './find.ts';
import { Inboxes, type Broadcast } from './inboxes.ts';
import { CURSOR_SLOTS, People, type PersonCursor, type PersonRecord } from './people.ts';
import { SharedText, TextOpError, type AppliedOp, type TextOp } from './text.ts';
import { CoEditError, type ClaimView, type CoEditEvent } from './types.ts';

export { EVERYONE, type Broadcast } from './inboxes.ts';

/** What changed on the copy, for whoever tells the people on it (./people-fanout.ts); `actor` caused it. */
export type FileChange = 'text' | 'claims' | 'people' | 'checks' | 'disk';

export interface SharedFileOptions {
  readonly projectId: string;
  readonly path: string;
  readonly featureId: string;
  readonly root: string;
  readonly initial: { readonly text: string; readonly etag: string | null };
  readonly disk: CoEditDiskPort;
  readonly git: CoEditGitPort | null;
  readonly checks: CoEditCheckPort | null;
  /** Every shared copy of the project (the checks write them all over the snapshot). */
  readonly overlay: () => ReadonlyMap<string, string>;
  readonly now: () => number;
  readonly strategy?: AnchorStrategy;
  readonly isExpired?: (claim: ClaimRecord, now: number) => boolean;
  readonly broadcast?: Broadcast;
  /** Test seam for the proof's mutants (a text that rebases another way); the real `SharedText` by default. */
  readonly textOf?: (initial: string) => SharedText;
  /** Something about the copy changed (the people on it should look again); never throws into the change. */
  readonly changed?: (change: FileChange, actor: string | null) => void;
}

const CHANGE_OF: Readonly<Record<CoEditEvent['kind'], FileChange>> = {
  joined: 'people',
  left: 'people',
  edited: 'text',
  claimed: 'claims',
  released: 'claims',
  expired: 'claims',
  checked: 'checks',
  written: 'disk',
  committed: 'disk',
};

/** The copy's state and the one place its text changes; ./shared-file.ts adds claims, checks, disk and git. */
export class SharedCore {
  readonly projectId: string;
  readonly path: string;
  protected feature: string;
  protected readonly doc: SharedText;
  protected readonly claims: RegionClaims;
  protected readonly agents_: Inboxes;
  protected readonly peopleOnFile: People;
  protected lastCheck: CoEditCheckResult | null = null;
  protected readonly checks: CheckQueue | null;
  protected readonly o: SharedFileOptions;
  /** Someone (an agent or a person) has been on the copy: a copy nobody has joined yet is still being opened. */
  #visited = false;

  constructor(options: SharedFileOptions) {
    this.o = options;
    this.agents_ = new Inboxes(options.broadcast);
    this.peopleOnFile = new People(options.now);
    this.projectId = options.projectId;
    this.path = options.path;
    this.feature = options.featureId;
    this.doc = options.textOf?.(options.initial.text) ?? new SharedText(options.initial.text);
    this.checks =
      options.checks === null
        ? null
        : new CheckQueue(options.checks, {
            path: options.path,
            current: () => ({ revision: this.revision, overlay: options.overlay() }),
            done: (result, author) => {
              this.lastCheck = result;
              this.emit({ kind: 'checked', result, at: options.now() }, author);
            },
          });
    this.claims = new RegionClaims({
      now: options.now,
      ...(options.strategy === undefined ? {} : { strategy: options.strategy }),
      ...(options.isExpired === undefined ? {} : { isExpired: options.isExpired }),
    });
  }

  /** The feature the agents on it work on; empty while only people are on it. */
  get featureId(): string {
    return this.feature;
  }

  /** A copy people opened has no feature until the first agent joins it. */
  adoptFeature(featureId: string): void {
    if (this.feature === '' && this.agents().length === 0) this.feature = featureId;
  }

  get text(): string {
    return this.doc.text;
  }

  get revision(): number {
    return this.doc.revision;
  }

  agents(): readonly string[] {
    return this.agents_.ids();
  }

  protected emit(event: CoEditEvent, actor: string | null): void {
    this.agents_.emit(event, actor);
    this.o.changed?.(CHANGE_OF[event.kind], actor);
  }

  /** Drops lapsed claims and tells everyone; called before anything reads or changes claims. */
  protected expire(): void {
    for (const claim of this.claims.expire()) {
      this.emit({ kind: 'expired', agentId: claim.agentId, claimId: claim.id, at: this.o.now() }, null);
    }
    if (this.peopleOnFile.expire().length > 0) this.o.changed?.('people', null);
  }

  /** Refuses an agent not on the copy; one on it is still here (its slot is not idle). */
  protected member(agentId: string): void {
    if (!this.agents_.has(agentId))
      throw new CoEditError(
        'not_joined',
        'open the shared file first (open_shared_file): an agent whose run ended, or that was idle for 10 minutes without a claim, has left it',
      );
    this.agents_.touch(agentId, this.o.now());
  }

  claimView(claim: ClaimRecord): ClaimView {
    return claimViewOf(claim, this.claims.region(claim, this.text), this.text);
  }

  /** Whether anyone has been on the copy yet (one nobody has joined is still being opened). */
  get visited(): boolean {
    return this.#visited;
  }

  join(agentId: string, name: string): void {
    const at = this.o.now();
    this.#visited = true;
    if (this.agents_.has(agentId)) {
      this.agents_.touch(agentId, at);
      return;
    }
    this.agents_.add({ agentId, name, joinedAt: at, lastSeenAt: at });
    this.emit({ kind: 'joined', agentId, name, at }, agentId);
  }

  /**
   * The agents that have gone without leaving: no call on the copy for `idleMs` and no live claim (a claim is renewed
   * by its edits and lasts at most 15 minutes, so an agent at work keeps its slot).
   */
  idleAgents(idleMs: number): readonly string[] {
    this.expire();
    const now = this.o.now();
    const claiming = new Set(this.claims.list().map((claim) => claim.agentId));
    return this.agents_
      .list()
      .filter((agent) => now - agent.lastSeenAt >= idleMs && !claiming.has(agent.agentId))
      .map((agent) => agent.agentId);
  }

  leave(agentId: string): void {
    if (!this.agents_.has(agentId)) return;
    this.claims.release(agentId, null);
    this.emit({ kind: 'left', agentId, at: this.o.now() }, agentId);
    this.agents_.remove(agentId);
  }

  /** What arrived for the agent since its last step (and empties its inbox). */
  drain(agentId: string): readonly CoEditEvent[] {
    this.expire();
    this.agents_.touch(agentId, this.o.now());
    return this.agents_.drain(agentId);
  }

  // People (A4g.10): they edit the same text and see the same claims, but need no claim of their own.

  /** A person joins or stays (the same call both ways). */
  joinPerson(id: string, name: string): void {
    this.expire();
    if (!this.peopleOnFile.has(id) && this.peopleOnFile.size() >= CURSOR_SLOTS) {
      throw new CoEditError('too_many', `${String(CURSOR_SLOTS)} people already edit this file`);
    }
    this.#visited = true;
    if (this.peopleOnFile.join(id, name)) this.o.changed?.('people', id);
  }

  leavePerson(id: string): void {
    if (this.peopleOnFile.leave(id)) this.o.changed?.('people', id);
  }

  people(): readonly PersonRecord[] {
    this.expire();
    return this.peopleOnFile.list();
  }

  /** A person's cursor, written against `revision`: kept as characters, so every later edit moves it. */
  cursor(id: string, revision: number, cursor: PersonCursor): void {
    const at = (position: number): number => this.rebased({ from: position, to: position, insert: '' }, revision).from;
    this.peopleOnFile.touch(id, { anchor: at(cursor.anchor), head: at(cursor.head) });
    this.o.changed?.('people', id);
  }

  /** The person is still here (nothing else changed). */
  keepPerson(id: string): void {
    this.peopleOnFile.touch(id, null);
  }

  /** The ops applied after `revision`, oldest first (`stale_revision` once they are no longer kept). */
  opsSince(revision: number): readonly AppliedOp[] {
    try {
      return this.doc.since(revision);
    } catch (error) {
      if (error instanceof TextOpError) throw new CoEditError('stale_revision', error.message);
      throw error;
    }
  }

  /**
   * A person's edits, each written against `revision` (disjoint, ascending): refused as a whole when any lies inside
   * an agent's live claim, otherwise applied last-first so none shifts another. Answers the ops as applied.
   */
  editByPerson(id: string, revision: number, ops: readonly TextOp[]): readonly AppliedOp[] {
    this.expire();
    const rebased = ops.map((op) => this.rebased(op, revision));
    for (const op of rebased) {
      const held = this.claims.blockedBy(id, this.text, op.from, op.to);
      if (held !== null) throw new CoEditError('held', 'that range is inside an agent’s claim', held.agentId);
    }
    const applied: AppliedOp[] = [];
    for (const op of [...rebased].sort((x, y) => y.from - x.from)) applied.push(this.apply(id, op, null));
    return applied;
  }

  protected rebased(op: TextOp, revision: number): TextOp {
    try {
      return this.doc.rebase(op, revision);
    } catch (error) {
      if (error instanceof TextOpError)
        throw new CoEditError(error.code === 'stale_revision' ? 'stale_revision' : 'out_of_range', error.message);
      throw error;
    }
  }

  /** The one place text changes: applies, moves every claim and cursor, tells the agents, queues the checks. */
  protected apply(author: string, op: TextOp, claimId: string | null): AppliedOp {
    const before = this.text;
    const applied = this.doc.apply(op, author);
    this.claims.move(op, author, before, this.text);
    this.peopleOnFile.move(op, author, this.text.length);
    if (claimId !== null) this.claims.renew(claimId);
    this.emit(
      {
        kind: 'edited',
        agentId: author,
        revision: applied.revision,
        from: op.from,
        removed: op.to - op.from,
        inserted: op.insert.length,
        at: this.o.now(),
      },
      author,
    );
    this.checks?.queue(applied.revision, author);
    return applied;
  }
}
