/**
 * The app folder's lock (L.10): `engine.lock`, created with O_EXCL (0600), so of every launcher that boots an engine
 * on one app folder (the CLI, the desktop app's sidecar, `cuck serve`) exactly one holds it. The file names the
 * holder: its pid, its start time where the OS gives one (./process.ts), an instance id, its version.
 *
 * A lock whose holder is gone (SIGKILL, a crash, a power cut leave it behind) is STALE and taken over:
 *  - its pid is not alive, or
 *  - its pid is alive but started at another time (the id was reused), or
 *  - it cannot be read and is older than STARTING_GRACE_MS (a holder killed between create and write).
 *
 * Taking over: a second O_EXCL file, `engine.lock.break`, guards the unlink, and the stale content is re-read under it,
 * so a launcher that judged the OLD lock stale can never delete the NEW one another launcher just made. The create
 * itself (O_EXCL) stays the only arbiter of who holds the folder. A breaker left by a launcher killed mid-takeover is
 * removed once it is older than BREAKER_STALE_MS.
 */
import { randomUUID } from 'node:crypto';
import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { open, readFile, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import * as z from 'zod';
import { pidAlive, processStartOf } from './process.ts';

export const ENGINE_LOCK = 'engine.lock';
const BREAKER = 'engine.lock.break';
/** How long a lock that cannot be parsed yet is taken for one being written. */
export const STARTING_GRACE_MS = 10_000;
const BREAKER_STALE_MS = 10_000;

const lockSchema = z.object({
  v: z.literal(1),
  pid: z.number().int().positive(),
  /** The OS's start time of `pid` (Linux), or null. */
  start: z.string().nullable(),
  instance: z.string().min(8),
  version: z.string(),
  acquiredAt: z.string(),
});
export type LockRecord = z.infer<typeof lockSchema>;

export class AppFolderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppFolderError';
  }
}

/** What is on disk now: the raw text (what a takeover compares), the record when it parses, and its age. */
export interface SeenLock {
  readonly raw: string;
  readonly record: LockRecord | null;
  readonly ageMs: number;
}

export type Verdict =
  /** Held by a process that is there (its start time matches, where one is known). */
  | 'live'
  /** Its holder is gone: take it over. */
  | 'stale'
  /** Being written right now: look again. */
  | 'starting';

export interface LockDeps {
  readonly now?: () => number;
  readonly pidAlive?: (pid: number) => boolean;
  readonly startOf?: (pid: number) => string | null;
}

export function judgeLock(seen: SeenLock, deps: LockDeps = {}): Verdict {
  const { record } = seen;
  if (record === null) return seen.ageMs > STARTING_GRACE_MS ? 'stale' : 'starting';
  if (!(deps.pidAlive ?? pidAlive)(record.pid)) return 'stale';
  if (record.start !== null) {
    const now = (deps.startOf ?? processStartOf)(record.pid);
    if (now !== null && now !== record.start) return 'stale';
  }
  return 'live';
}

export async function readLock(dir: string, now: () => number = Date.now): Promise<SeenLock | null> {
  const file = join(dir, ENGINE_LOCK);
  let raw: string;
  let mtimeMs: number;
  try {
    [raw, { mtimeMs }] = await Promise.all([readFile(file, 'utf8'), stat(file)]);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  let record: LockRecord | null;
  try {
    const parsed = lockSchema.safeParse(JSON.parse(raw));
    record = parsed.success ? parsed.data : null;
  } catch {
    record = null;
  }
  return { raw, record, ageMs: Math.max(0, now() - mtimeMs) };
}

/** The lock this process holds. `release` removes it only while it is still this process's. */
export interface HeldLock {
  readonly record: LockRecord;
  readonly dir: string;
  release(): Promise<void>;
  /** For `process.on('exit')`, where nothing asynchronous runs. */
  releaseSync(): void;
}

/** This process's record (its pid, its start time, a fresh instance id). */
export function ownRecord(version: string, now: Date = new Date()): LockRecord {
  return {
    v: 1,
    pid: process.pid,
    start: processStartOf(process.pid),
    instance: randomUUID(),
    version,
    acquiredAt: now.toISOString(),
  };
}

/** One O_EXCL create: the lock if this process now holds the folder, null when someone else does. */
export async function tryCreateLock(dir: string, record: LockRecord): Promise<HeldLock | null> {
  const file = join(dir, ENGINE_LOCK);
  const raw = `${JSON.stringify(record)}\n`;
  let handle;
  try {
    handle = await open(file, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null;
    throw error;
  }
  try {
    await handle.writeFile(raw, 'utf8');
  } finally {
    await handle.close();
  }
  const ours = (text: string): boolean => text === raw;
  return {
    record,
    dir,
    async release() {
      const now = await readFile(file, 'utf8').catch(() => null);
      if (now !== null && ours(now)) await unlink(file).catch(() => undefined);
    },
    releaseSync() {
      try {
        if (ours(readFileSync(file, 'utf8'))) unlinkSync(file);
      } catch {
        // Gone already.
      }
    },
  };
}

/**
 * Removes a lock judged stale, if the file still holds exactly what was judged (`seenRaw`). False when another
 * launcher is taking over right now, or already made a new lock: the caller looks again.
 */
export async function breakStaleLock(dir: string, seenRaw: string, now: () => number = Date.now): Promise<boolean> {
  const breaker = join(dir, BREAKER);
  let fd: number;
  try {
    fd = openSync(breaker, 'wx', 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    // A breaker left by a launcher killed mid-takeover: clear it, then the caller tries again.
    const age = await stat(breaker).then(
      (info) => now() - info.mtimeMs,
      () => 0,
    );
    if (age > BREAKER_STALE_MS) await unlink(breaker).catch(() => undefined);
    return false;
  }
  try {
    writeSync(fd, String(process.pid));
    const current = await readFile(join(dir, ENGINE_LOCK), 'utf8').catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    if (current === null) return true;
    if (current !== seenRaw) return false;
    await unlink(join(dir, ENGINE_LOCK)).catch(() => undefined);
    return true;
  } finally {
    closeSync(fd);
    await unlink(breaker).catch(() => undefined);
  }
}

export type Claim =
  | { readonly kind: 'holder'; readonly lock: HeldLock }
  | { readonly kind: 'held'; readonly record: LockRecord; readonly ageMs: number; readonly raw: string };

export interface ClaimOptions extends LockDeps {
  readonly version: string;
  /** How long to keep looking while a lock is being written or taken over (default 10 s). */
  readonly timeoutMs?: number;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Takes the folder, or names the live holder. Stale locks are taken over on the way. */
export async function claimLock(dir: string, options: ClaimOptions): Promise<Claim> {
  const clock = options.now ?? Date.now;
  const deadline = clock() + (options.timeoutMs ?? STARTING_GRACE_MS);
  for (;;) {
    const held = await tryCreateLock(dir, ownRecord(options.version));
    if (held !== null) return { kind: 'holder', lock: held };
    const seen = await readLock(dir, clock);
    if (seen !== null) {
      const verdict = judgeLock(seen, options);
      if (verdict === 'live' && seen.record !== null) {
        return { kind: 'held', record: seen.record, ageMs: seen.ageMs, raw: seen.raw };
      }
      if (verdict === 'stale' && (await breakStaleLock(dir, seen.raw, clock))) continue;
    }
    if (clock() > deadline) throw new AppFolderError(`the app folder's lock stayed unreadable (${dir})`);
    await pause(25 + Math.floor(Math.random() * 50));
  }
}
