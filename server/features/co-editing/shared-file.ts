/**
 * One shared live copy of one file (A4g.9; docs/architecture/co-editing.md): what the agents on it do (region claims,
 * edits inside them), the checks after every change, and the only way the file reaches the disk and git (`write`,
 * `commit`). The state, the people (A4g.10) and the one place text changes are ./shared-core.ts.
 *
 *  - An edit names the revision it was written against and is rebased onto the text as it is (./text.ts); an agent's
 *    must lie inside one of its own live claims and outside everyone else's (./claims.ts).
 *  - After every applied edit the checks run (one at a time; edits that land while one runs are answered by the
 *    next run, which `covers` them) and the result goes to EVERY agent on the file (`broadcast`).
 *  - Events wait in each agent's inbox until its next step drains them.
 */
import path from 'node:path';
import { CLAIM_TTL_MS } from './claims.ts';
import { DiskConflict } from './ports.ts';
import { findOnce } from './find.ts';
import { SharedCore, type SharedFileOptions } from './shared-core.ts';
import type { TextOp } from './text.ts';
import { CoEditError, type ClaimInput, type ClaimView, type EditInput, type SharedFileView } from './types.ts';

export { EVERYONE, type Broadcast } from './inboxes.ts';
export type { FileChange, SharedFileOptions } from './shared-core.ts';

export class SharedFile extends SharedCore {
  protected etag: string | null;
  protected writtenRevision = 0;
  protected lastCommit: string | null = null;
  /** The disk write in flight: flushes run one at a time (see `flush`). */
  private flushing: Promise<unknown> = Promise.resolve();

  constructor(options: SharedFileOptions) {
    super(options);
    this.etag = options.initial.etag;
  }

  claim(agentId: string, input: ClaimInput, ttlMs = CLAIM_TTL_MS, note = ''): ClaimView {
    this.member(agentId);
    this.expire();
    const range =
      'excerpt' in input
        ? findOnce(this.text, input.excerpt, 'the shared copy')
        : (({ from, to }) => ({ start: from, end: to }))(
            this.rebased({ from: input.start, to: input.end, insert: '' }, input.revision),
          );
    const outcome = this.claims.claim(agentId, this.text, range, ttlMs, note.slice(0, 200));
    if (!outcome.ok) {
      const held = this.claimView(outcome.heldBy);
      throw new CoEditError(
        'held',
        `lines ${String(held.startLine)}–${String(held.endLine)} are claimed by another agent until ${new Date(held.expiresAt).toISOString()}`,
        outcome.heldBy.agentId,
      );
    }
    const view = this.claimView(outcome.claim);
    this.emit({ kind: 'claimed', claim: view, at: this.o.now() }, agentId);
    return view;
  }

  release(agentId: string, claimId: string | null): number {
    this.member(agentId);
    const gone = this.claims.release(agentId, claimId);
    for (const claim of gone) this.emit({ kind: 'released', agentId, claimId: claim.id, at: this.o.now() }, agentId);
    return gone.length;
  }

  /** Applies an edit and queues the checks; answers the new revision and the claim it went through. */
  edit(agentId: string, input: EditInput): { readonly revision: number; readonly claim: ClaimView } {
    this.member(agentId);
    this.expire();
    let op: TextOp;
    if ('claimId' in input) {
      const claim = this.claims.list().find((c) => c.id === input.claimId && c.agentId === agentId);
      if (claim === undefined) throw new CoEditError('not_claimed', 'that claim is not yours or has expired');
      const region = this.claims.region(claim, this.text);
      const found = findOnce(this.text.slice(region.start, region.end), input.oldText, 'your claim');
      op = { from: region.start + found.start, to: region.start + found.end, insert: input.newText };
    } else {
      op = this.rebased({ from: input.from, to: input.to, insert: input.insert }, input.revision);
    }
    const held = this.claims.blockedBy(agentId, this.text, op.from, op.to);
    if (held !== null) throw new CoEditError('held', 'that range is inside another agent’s claim', held.agentId);
    const own = this.claims.covering(agentId, this.text, op.from, op.to);
    if (own === null) throw new CoEditError('not_claimed', 'claim the region before editing it');
    const applied = this.apply(agentId, op, own.id);
    return { revision: applied.revision, claim: this.claimView(this.claims.get(own.id) ?? own) };
  }

  /** Resolves when every queued check has run. */
  settled(): Promise<void> {
    return this.checks?.settled() ?? Promise.resolve();
  }

  /** The tree this copy is written to and committed in (its agents' own: a lane's worktree, or the project's folder). */
  get root(): string {
    return this.o.root;
  }

  /** The file on disk a write of this copy lands in. */
  get diskPath(): string {
    return path.join(this.o.root, this.path);
  }

  /** Writes the shared copy to disk (the only disk write of this file while it is shared). */
  async write(agentId: string): Promise<number> {
    this.member(agentId);
    return this.flush(agentId);
  }

  /** A person's save: the same one disk write, by someone on the copy. */
  async writeByPerson(id: string): Promise<number> {
    if (!this.peopleOnFile.has(id)) throw new CoEditError('not_joined', 'open the shared file first');
    return this.flush(id);
  }

  /**
   * One disk write at a time, each of the copy's text when its turn comes. Two agents releasing with `write` at once
   * used to overlap: both read the disk's etag before either wrote, so neither conflicted, and whichever finished
   * last won, which could be the earlier text, missing the other's edit.
   */
  flush(author: string): Promise<number> {
    const next = this.flushing.then(() => this.flushNow(author));
    this.flushing = next.catch(() => undefined);
    return next;
  }

  private async flushNow(author: string): Promise<number> {
    const revision = this.revision;
    try {
      const { etag } = await this.o.disk.write(this.path, this.text, this.etag);
      this.etag = etag;
    } catch (error) {
      if (error instanceof DiskConflict) throw new CoEditError('disk_conflict', error.message);
      throw error;
    }
    this.writtenRevision = revision;
    this.emit({ kind: 'written', agentId: author, revision, at: this.o.now() }, author);
    return revision;
  }

  /** Writes, then commits exactly this file (the only commit of it while it is shared). */
  async commit(agentId: string, message: string, trailers: Readonly<Record<string, string>> = {}): Promise<string> {
    const git = this.o.git;
    if (git === null) throw new CoEditError('commit_failed', 'this project has no git service');
    const revision = await this.write(agentId);
    const names = [...this.agents_.list(), ...this.peopleOnFile.list()].map((who) => who.name).join(', ');
    let sha: string;
    try {
      ({ sha } = await git.commit({
        worktree: this.o.root,
        message,
        paths: [this.path],
        trailers: { ...trailers, 'Co-Edited-By': names },
      }));
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      throw new CoEditError(/nothing to commit/i.test(text) ? 'nothing_to_commit' : 'commit_failed', text);
    }
    this.lastCommit = sha;
    this.emit({ kind: 'committed', agentId, revision, sha, at: this.o.now() }, agentId);
    return sha;
  }

  view(): SharedFileView {
    this.expire();
    return {
      projectId: this.projectId,
      path: this.path,
      featureId: this.featureId,
      revision: this.revision,
      text: this.text,
      participants: this.agents_.list(),
      claims: this.claims.list().map((claim) => this.claimView(claim)),
      writtenRevision: this.writtenRevision,
      lastCommit: this.lastCommit,
      lastCheck: this.lastCheck,
      checking: this.checks?.busy() ?? false,
    };
  }
}
