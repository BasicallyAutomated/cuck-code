/**
 * The hub's half of the app link's request rules (hub API 2.0): what AutoHUB's plugin (and any stand-in hub) runs on
 * every signed call before it acts. One implementation for every hub, so the rules cannot be weaker on one of them.
 *
 *   1. the install is known and its public key is on file             else `unauthorized`
 *   2. the signature verifies over the exact payload (./signing.ts)  else `unauthorized` (a missing one too)
 *   3. the timestamp is inside the replay window                      else `stale`
 *   4. the nonce was not seen for this install inside the window      else `replayed`
 *
 * And for batches (`AppLinkSequencer`): a batch's seq must come after the last accepted; the exact repeat of the
 * last one (its receipt was lost) is `duplicate`; anything else at or below it is `out-of-order`. Rows are kept once
 * per id (`AppLinkRowLedger`), which is what makes the app's at-least-once delivery safe.
 *
 * The checks are one replaceable table (`appLinkVerifierChecks`) so a proof can weaken ONE of them (a mutant) and
 * show its test catches it; production never changes them (`resetAppLinkVerifierChecks`).
 */
import {
  linkBodyDigest,
  linkRequestPayload,
  linkWithinWindow,
  verifyLinkSignature,
  APP_LINK_REPLAY_WINDOW_MS,
} from './signing.ts';
import { APP_LINK_HEADERS, type AppLinkErrorCode } from './wire.ts';

export interface AppLinkVerifierChecks {
  signatureValid(publicKey: string, payload: Uint8Array<ArrayBuffer>, signature: string | undefined): Promise<boolean>;
  timestampFresh(timestamp: number, now: number): boolean;
  /** True when the nonce is new for this install (and records it). */
  nonceFresh(store: AppLinkNonceStore, installId: string, nonce: string, now: number): boolean;
  /** True when a row id is new to the ledger (and records it). */
  rowNew(seen: Set<string>, rowId: string): boolean;
}

function realChecks(): AppLinkVerifierChecks {
  return {
    signatureValid: async (publicKey, payload, signature) =>
      signature !== undefined && signature !== '' && (await verifyLinkSignature(publicKey, payload, signature)),
    timestampFresh: (timestamp, now) => linkWithinWindow(timestamp, now),
    nonceFresh: (store, installId, nonce, now) => store.claim(installId, nonce, now),
    rowNew: (seen, rowId) => {
      if (seen.has(rowId)) return false;
      seen.add(rowId);
      return true;
    },
  };
}

export const appLinkVerifierChecks: AppLinkVerifierChecks = realChecks();

/** Puts every real check back (after a mutant run). */
export function resetAppLinkVerifierChecks(): void {
  Object.assign(appLinkVerifierChecks, realChecks());
}

/** The nonces seen per install inside the replay window (in memory; a hub with several processes shares one). */
export class AppLinkNonceStore {
  readonly #seen = new Map<string, number>();

  /** True when `nonce` is new for `installId`; records it. Forgets nonces older than the window. */
  claim(installId: string, nonce: string, now: number): boolean {
    for (const [key, at] of this.#seen) if (now - at > 2 * APP_LINK_REPLAY_WINDOW_MS) this.#seen.delete(key);
    const key = `${installId}\n${nonce}`;
    if (this.#seen.has(key)) return false;
    this.#seen.set(key, now);
    return true;
  }
}

export interface AppLinkIncomingRequest {
  readonly method: string;
  /** Relative to the plugin base, with the query (`/app/batches`). */
  readonly path: string;
  readonly header: (name: string) => string | undefined;
  readonly body: string | Uint8Array | null;
}

export type AppLinkVerdict =
  | { readonly ok: true; readonly installId: string }
  | { readonly ok: false; readonly code: Extract<AppLinkErrorCode, 'unauthorized' | 'stale' | 'replayed'> };

export interface AppLinkVerifierOptions {
  /** The install's public key (base64url), or null for an unknown or unlinked install. */
  readonly publicKeyOf: (installId: string) => Promise<string | null>;
  readonly nonces: AppLinkNonceStore;
  readonly now?: () => number;
}

/** Checks one signed request; answers who sent it or why it is refused. */
export function createAppLinkVerifier(options: AppLinkVerifierOptions) {
  const now = options.now ?? (() => Date.now());
  return async (request: AppLinkIncomingRequest): Promise<AppLinkVerdict> => {
    const installId = request.header(APP_LINK_HEADERS.install) ?? '';
    const timestampText = request.header(APP_LINK_HEADERS.timestamp) ?? '';
    const nonce = request.header(APP_LINK_HEADERS.nonce) ?? '';
    const signature = request.header(APP_LINK_HEADERS.signature);
    if (installId === '') return { ok: false, code: 'unauthorized' };
    const publicKey = await options.publicKeyOf(installId);
    if (publicKey === null) return { ok: false, code: 'unauthorized' };
    const timestamp = /^\d{1,16}$/.test(timestampText) ? Number(timestampText) : Number.NaN;
    const payload = linkRequestPayload({
      method: request.method,
      path: request.path,
      timestamp,
      nonce,
      installId,
      bodyDigest: await linkBodyDigest(request.body),
    });
    if (!(await appLinkVerifierChecks.signatureValid(publicKey, payload, signature))) {
      return { ok: false, code: 'unauthorized' };
    }
    const at = now();
    if (!appLinkVerifierChecks.timestampFresh(timestamp, at)) return { ok: false, code: 'stale' };
    if (nonce === '' || !appLinkVerifierChecks.nonceFresh(options.nonces, installId, nonce, at)) {
      return { ok: false, code: 'replayed' };
    }
    return { ok: true, installId };
  };
}

export type AppLinkSequenceVerdict =
  { readonly status: 'accepted' | 'duplicate' } | { readonly status: 'out-of-order'; readonly lastSeq: number };

/** The last accepted batch per install, and its body digest (a hub persists this; here in memory). */
export class AppLinkSequencer {
  readonly #last = new Map<string, { readonly seq: number; readonly digest: string }>();

  lastSeq(installId: string): number {
    return this.#last.get(installId)?.seq ?? 0;
  }

  /** Decides a batch; records it when accepted. */
  accept(installId: string, seq: number, digest: string): AppLinkSequenceVerdict {
    const last = this.#last.get(installId) ?? { seq: 0, digest: '' };
    if (!Number.isSafeInteger(seq) || seq < 1) return { status: 'out-of-order', lastSeq: last.seq };
    if (seq === last.seq && digest === last.digest) return { status: 'duplicate' };
    if (seq <= last.seq) return { status: 'out-of-order', lastSeq: last.seq };
    this.#last.set(installId, { seq, digest });
    return { status: 'accepted' };
  }

  forget(installId: string): void {
    this.#last.delete(installId);
  }
}

/** The outbox rows a hub holds, once per id (a hub persists this; here in memory). */
export class AppLinkRowLedger<Row extends { readonly id: string }> {
  readonly #seen = new Set<string>();
  readonly rows: Row[] = [];

  /** Keeps the new ones; answers every id it now holds of `incoming` (new or already held). */
  keep(incoming: readonly Row[]): readonly string[] {
    for (const row of incoming) if (appLinkVerifierChecks.rowNew(this.#seen, row.id)) this.rows.push(row);
    return incoming.map((row) => row.id);
  }
}
