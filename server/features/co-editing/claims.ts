/**
 * Region claims on a shared file (A4g.9): an agent claims the characters it is about to change, edits only inside its
 * own live claims, and never inside another agent's. A claim EXPIRES (`ttlMs` after it was taken or last used), so an
 * agent that stalls or dies never holds a region for good: once it lapses, a second agent takes the region.
 *
 * A claim's ends are ANCHORS moved by every edit through an `AnchorStrategy`. The real one anchors to characters
 * (./text.ts › mapPosition): text inserted above a region moves the region with it. Another agent's insert exactly at
 * a region's start or end lands outside it; the owner's own insert at its end grows it.
 */
import { randomUUID } from 'node:crypto';
import { mapPosition, type TextOp } from './text.ts';

export interface Region {
  readonly start: number;
  readonly end: number;
}

/** A strategy's own record of a region (characters for the real one). */
export interface AnchoredRegion {
  readonly kind: string;
  readonly a: number;
  readonly b: number;
}

export interface AnchorStrategy {
  readonly name: string;
  anchor(text: string, region: Region): AnchoredRegion;
  /** After `op` turned `before` into `after`; `own`: the claim's owner made the edit. */
  move(anchored: AnchoredRegion, op: TextOp, before: string, after: string, own: boolean): AnchoredRegion;
  resolve(anchored: AnchoredRegion, text: string): Region;
}

/** Anchored to characters (the real strategy). */
export const CHARACTER_ANCHORS: AnchorStrategy = {
  name: 'characters',
  anchor: (_text, region) => ({ kind: 'characters', a: region.start, b: region.end }),
  move(anchored, op, _before, _after, own) {
    const a = mapPosition(anchored.a, op, own ? -1 : 1);
    const b = Math.max(a, mapPosition(anchored.b, op, own ? 1 : -1));
    return { kind: 'characters', a, b };
  },
  resolve: (anchored, text) => ({ start: Math.min(anchored.a, text.length), end: Math.min(anchored.b, text.length) }),
};

/** Default claim lifetime: two minutes after it was taken or last used. */
export const CLAIM_TTL_MS = 120_000;
export const MAX_CLAIM_TTL_MS = 15 * 60_000;

export interface ClaimRecord {
  readonly id: string;
  readonly agentId: string;
  readonly anchored: AnchoredRegion;
  readonly ttlMs: number;
  readonly expiresAt: number;
  readonly note: string;
}

export interface ClaimsOptions {
  readonly strategy?: AnchorStrategy;
  readonly now: () => number;
  /** Whether a claim has lapsed at `now` (default: past `expiresAt`). */
  readonly isExpired?: (claim: ClaimRecord, now: number) => boolean;
}

export type ClaimOutcome =
  { readonly ok: true; readonly claim: ClaimRecord } | { readonly ok: false; readonly heldBy: ClaimRecord };

const overlaps = (r: Region, from: number, to: number): boolean =>
  from === to ? r.start < from && from < r.end : from < r.end && r.start < to;

export class RegionClaims {
  readonly strategy: AnchorStrategy;
  readonly #now: () => number;
  readonly #isExpired: (claim: ClaimRecord, now: number) => boolean;
  readonly #claims = new Map<string, ClaimRecord>();

  constructor(options: ClaimsOptions) {
    this.strategy = options.strategy ?? CHARACTER_ANCHORS;
    this.#now = options.now;
    this.#isExpired = options.isExpired ?? ((claim, now) => now >= claim.expiresAt);
  }

  /** Drops the claims that lapsed and answers them (oldest expiry first). */
  expire(): readonly ClaimRecord[] {
    const now = this.#now();
    const gone = [...this.#claims.values()].filter((claim) => this.#isExpired(claim, now));
    for (const claim of gone) this.#claims.delete(claim.id);
    return gone.sort((x, y) => x.expiresAt - y.expiresAt);
  }

  /** The live claims (call `expire` first to drop lapsed ones). */
  list(): readonly ClaimRecord[] {
    return [...this.#claims.values()];
  }

  /** The claim as it is now (its anchors move with every edit), or null once released or lapsed. */
  get(claimId: string): ClaimRecord | null {
    return this.#claims.get(claimId) ?? null;
  }

  region(claim: ClaimRecord, text: string): Region {
    return this.strategy.resolve(claim.anchored, text);
  }

  /** Another agent's live claim overlapping `[from, to)`, or null. */
  blockedBy(agentId: string, text: string, from: number, to: number): ClaimRecord | null {
    for (const claim of this.#claims.values()) {
      if (claim.agentId !== agentId && overlaps(this.region(claim, text), from, to)) return claim;
    }
    return null;
  }

  /** The agent's own live claim containing `[from, to)`, or null. */
  covering(agentId: string, text: string, from: number, to: number): ClaimRecord | null {
    for (const claim of this.#claims.values()) {
      if (claim.agentId !== agentId) continue;
      const region = this.region(claim, text);
      if (region.start <= from && to <= region.end) return claim;
    }
    return null;
  }

  claim(agentId: string, text: string, region: Region, ttlMs: number, note: string): ClaimOutcome {
    const held = this.blockedBy(agentId, text, region.start, Math.max(region.end, region.start + 1));
    if (held !== null) return { ok: false, heldBy: held };
    const ttl = Math.min(Math.max(ttlMs, 1_000), MAX_CLAIM_TTL_MS);
    const claim: ClaimRecord = {
      id: randomUUID(),
      agentId,
      anchored: this.strategy.anchor(text, region),
      ttlMs: ttl,
      expiresAt: this.#now() + ttl,
      note,
    };
    this.#claims.set(claim.id, claim);
    return { ok: true, claim };
  }

  /** Using a claim keeps it: its lifetime starts again. */
  renew(claimId: string): void {
    const claim = this.#claims.get(claimId);
    if (claim !== undefined) this.#claims.set(claimId, { ...claim, expiresAt: this.#now() + claim.ttlMs });
  }

  /** Every claim's anchors after `op` by `author` turned `before` into `after`. */
  move(op: TextOp, author: string, before: string, after: string): void {
    for (const [id, claim] of this.#claims) {
      this.#claims.set(id, {
        ...claim,
        anchored: this.strategy.move(claim.anchored, op, before, after, claim.agentId === author),
      });
    }
  }

  /** Releases one claim of the agent's, or all of them; answers what went. */
  release(agentId: string, claimId: string | null): readonly ClaimRecord[] {
    const gone = [...this.#claims.values()].filter(
      (claim) => claim.agentId === agentId && (claimId === null || claim.id === claimId),
    );
    for (const claim of gone) this.#claims.delete(claim.id);
    return gone;
  }
}
