/**
 * The LAN page's sign-ins (A1.20, kept across restarts 2026-11-23). A sign-in on the page (`/__lan/login`, gateway.ts)
 * is a random 256-bit token in an HttpOnly cookie; this keeps only its SHA-256, with when it was made, last used and
 * when it ends. The rows live in the app's database (the lan module's `lan_sessions`, server/features/lan/sessions.ts),
 * so a restart of the app (a deploy, an update, a crash) no longer signs out every browser, phone and linked desktop
 * window: before, the gateway kept them in a Map and every restart answered them `password-required`.
 *
 * The lifetime rules are the ones the Map had:
 *  - a sign-in lasts 30 days from when it was made (`SESSION_MS`); it does not slide, using it never extends it;
 *  - at most `MAX_SESSIONS` are kept: a new one past that ends the oldest;
 *  - sign-out ends that one; a password change from the page ends every other one (page-password.ts); a password set,
 *    changed or removed in the app, and the page turned off, end them all (controller.ts);
 *  - (accounts phase 2c) a person disabled, or their password reset or changed, ends that person's sign-ins only
 *    (`removeFor`; when they changed it themselves on the page, the sign-in they did it from is kept);
 *  - an expired one is refused, and deleted when it is seen and by the module's housekeeping (`expire`).
 *
 * The rows are read through a small cache of the sign-ins seen valid (one process owns the page and is the only
 * writer, so the cache never disagrees with the rows): a request does not wait on the database once its sign-in was
 * seen. `last_used_at` is written at most every `TOUCH_MS`. Nothing here ever logs a token or its hash.
 *
 * A sign-out never loses to a read in flight: a request whose row was read while a sign-out (one, or all) started
 * would otherwise put the ended sign-in back into the cache after the sign-out cleared it, and a stolen cookie sent
 * without pause would outlive the password change meant to end it. So every sign-out bumps `generation` before it
 * deletes, and a read that sees the generation move waits for the sign-outs to finish and reads the row again.
 */
import { createHash, randomBytes } from 'node:crypto';

/** How long a sign-in lasts, from when it was made. */
export const SESSION_MS = 30 * 86_400_000;
/** The most sign-ins kept; a new one past this ends the oldest. */
export const MAX_SESSIONS = 200;
/** How often a sign-in's `last_used_at` is written while it is used. */
export const TOUCH_MS = 5 * 60_000;
/** A cookie value longer than this is never a token of ours (43 characters: 32 bytes, base64url). */
const MAX_TOKEN = 200;
/** How often a read that a sign-out overtook is tried again before the request is refused. */
const READ_TRIES = 3;

/** One stored sign-in: the token's hash, never the token. Times are milliseconds since the epoch. */
export interface LanSessionRow {
  readonly hash: string;
  readonly createdAt: number;
  readonly lastUsedAt: number;
  readonly expiresAt: number;
  /**
   * Who signed in (accounts plan, phase 1): the account's user id once the page signs in by account; null or absent
   * for a sign-in made with the page's shared password (before onboarding, or a row kept from then).
   */
  readonly userId?: string | null;
}

/** A valid sign-in as the gateway sees it: its key (from the token) and who it is. */
export interface LanSignIn {
  readonly key: string;
  readonly userId: string | null;
}

/** Where the sign-ins are kept: the database (the lan module), or memory (a gateway on its own, in tests). */
export interface LanSessionRows {
  get(hash: string): Promise<LanSessionRow | null>;
  insert(row: LanSessionRow): Promise<void>;
  touch(hash: string, at: number): Promise<void>;
  /** Records who a sign-in is (the browser that onboarded, accounts plan phase 1). */
  setUser(hash: string, userId: string): Promise<void>;
  delete(hash: string): Promise<void>;
  /** Deletes every row but `keep`'s; answers how many. */
  deleteAll(keep: string | null): Promise<number>;
  /** Deletes the rows of the person `userId` but `keep`'s; answers how many. */
  deleteFor(userId: string, keep: string | null): Promise<number>;
  /** Deletes the rows that ended at or before `now`; answers how many. */
  deleteExpired(now: number): Promise<number>;
  /** Keeps the `max` newest rows (by when they were made) and deletes the rest. */
  trim(max: number): Promise<void>;
}

export interface LanSessionStore {
  /** The key of the valid sign-in this cookie value names, or null. An expired one is deleted when seen. */
  find(token: string): Promise<string | null>;
  /** The same, with who signed in (`find` is this without the user). */
  signIn(token: string): Promise<LanSignIn | null>;
  /** A new sign-in, for `userId` when the page signs in by account: answers its token (only ever the cookie's). */
  create(userId?: string | null): Promise<string>;
  /**
   * Makes the sign-in keyed `key` (from `signIn`) the account `userId`'s: the browser that made the admin at first-run
   * onboarding stays signed in once the page signs in by account.
   */
  adopt(key: string, userId: string): Promise<void>;
  /** Ends the sign-in this cookie value names (sign-out). */
  remove(token: string): Promise<void>;
  /** Ends every sign-in but the one keyed `keep` (from `find`); answers how many ended. */
  removeAll(keep?: string): Promise<number>;
  /**
   * Ends every sign-in of the person `userId` but the one keyed `keep` (accounts phase 2c: a person disabled, their
   * password reset or changed); answers how many ended. The cache forgets them before the rows go, as `removeAll`.
   */
  removeFor(userId: string, keep?: string | null): Promise<number>;
  /** Deletes the expired sign-ins (housekeeping); answers how many. */
  expire(): Promise<number>;
}

/** The key a token is stored under: its SHA-256, hex. */
export function sessionKey(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function memoryLanSessionRows(): LanSessionRows {
  const rows = new Map<string, LanSessionRow>();
  return {
    get: (hash) => Promise.resolve(rows.get(hash) ?? null),
    insert: (row) => {
      rows.set(row.hash, row);
      return Promise.resolve();
    },
    touch: (hash, at) => {
      const row = rows.get(hash);
      if (row !== undefined) rows.set(hash, { ...row, lastUsedAt: at });
      return Promise.resolve();
    },
    setUser: (hash, userId) => {
      const row = rows.get(hash);
      if (row !== undefined) rows.set(hash, { ...row, userId });
      return Promise.resolve();
    },
    delete: (hash) => {
      rows.delete(hash);
      return Promise.resolve();
    },
    deleteAll: (keep) => {
      let count = 0;
      for (const hash of [...rows.keys()]) {
        if (hash === keep) continue;
        rows.delete(hash);
        count++;
      }
      return Promise.resolve(count);
    },
    deleteFor: (userId, keep) => {
      let count = 0;
      for (const [hash, row] of [...rows]) {
        if (hash === keep || row.userId !== userId) continue;
        rows.delete(hash);
        count++;
      }
      return Promise.resolve(count);
    },
    deleteExpired: (now) => {
      let count = 0;
      for (const [hash, row] of [...rows]) {
        if (row.expiresAt > now) continue;
        rows.delete(hash);
        count++;
      }
      return Promise.resolve(count);
    },
    trim: (max) => {
      const newestFirst = [...rows.values()].sort((a, b) => b.createdAt - a.createdAt);
      for (const row of newestFirst.slice(max)) rows.delete(row.hash);
      return Promise.resolve();
    },
  };
}

export interface LanSessionOptions {
  readonly rows: LanSessionRows;
  readonly now?: () => number;
  /** A fresh token (default: 32 random bytes, base64url). */
  readonly token?: () => string;
  /** A failed `last_used_at` write (it never fails the request). */
  readonly onTouchError?: (error: unknown) => void;
}

export function createLanSessions(options: LanSessionOptions): LanSessionStore {
  const { rows } = options;
  const now = options.now ?? Date.now;
  /** The sign-ins seen valid: their end, when their `last_used_at` was last written, and who signed in. */
  const seen = new Map<string, { expiresAt: number; touchedAt: number; userId: string | null }>();
  const forget = (hash: string): void => {
    seen.delete(hash);
  };
  /** Bumped when a sign-out starts: a read in flight across it reads again (this file's header). */
  let generation = 0;
  /** The sign-outs in flight (settled, never rejected). */
  let signingOut: Promise<void> = Promise.resolve();
  const signOut = <T>(fn: () => Promise<T>): Promise<T> => {
    generation++;
    const done = fn();
    const settled = done.then(
      () => undefined,
      () => undefined,
    );
    signingOut = Promise.all([signingOut, settled]).then(() => undefined);
    return done;
  };
  const store: LanSessionStore = {
    async find(token) {
      return (await store.signIn(token))?.key ?? null;
    },
    async signIn(token) {
      if (token.length === 0 || token.length > MAX_TOKEN) return null;
      const hash = sessionKey(token);
      let entry = seen.get(hash);
      for (let tries = 0; entry === undefined; tries++) {
        const before = generation;
        const row = await rows.get(hash);
        if (generation !== before) {
          // A sign-out started while the row was read: the row may already be ended. Read it again once they finish
          // (and refuse, never cache, if sign-outs keep arriving).
          if (tries >= READ_TRIES) return null;
          await signingOut;
          continue;
        }
        if (row === null) return null;
        entry = { expiresAt: row.expiresAt, touchedAt: row.lastUsedAt, userId: row.userId ?? null };
        if (seen.size >= MAX_SESSIONS * 2) seen.clear();
        seen.set(hash, entry);
      }
      const at = now();
      if (entry.expiresAt <= at) {
        forget(hash);
        await rows.delete(hash);
        return null;
      }
      if (at - entry.touchedAt >= TOUCH_MS) {
        entry.touchedAt = at;
        rows.touch(hash, at).catch((error: unknown) => options.onTouchError?.(error));
      }
      return { key: hash, userId: entry.userId };
    },
    async create(userId = null) {
      const token = options.token?.() ?? randomBytes(32).toString('base64url');
      const at = now();
      const hash = sessionKey(token);
      await rows.insert({ hash, createdAt: at, lastUsedAt: at, expiresAt: at + SESSION_MS, userId });
      await rows.trim(MAX_SESSIONS);
      // The trim may have ended the oldest: the cache learns the survivors again from the rows.
      seen.clear();
      seen.set(hash, { expiresAt: at + SESSION_MS, touchedAt: at, userId });
      return token;
    },
    async adopt(key, userId) {
      await rows.setUser(key, userId);
      const entry = seen.get(key);
      if (entry !== undefined) entry.userId = userId;
    },
    async remove(token) {
      if (token.length === 0 || token.length > MAX_TOKEN) return;
      const hash = sessionKey(token);
      forget(hash);
      await signOut(() => rows.delete(hash));
    },
    async removeAll(keep) {
      for (const hash of [...seen.keys()]) if (hash !== keep) forget(hash);
      return signOut(() => rows.deleteAll(keep ?? null));
    },
    async removeFor(userId, keep = null) {
      for (const [hash, entry] of [...seen]) if (entry.userId === userId && hash !== keep) forget(hash);
      return signOut(() => rows.deleteFor(userId, keep));
    },
    async expire() {
      const at = now();
      for (const [hash, entry] of [...seen]) if (entry.expiresAt <= at) forget(hash);
      return rows.deleteExpired(at);
    },
  };
  return store;
}
