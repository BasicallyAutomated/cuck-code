/**
 * One engine per app folder (L.10; docs/architecture/local-mode.md § One engine per app folder). Every launcher (the
 * CLI, the desktop app's sidecar, `cuck serve`, `cuck mcp`) calls `openAppEngine` with how to boot an engine:
 *
 *  - the first takes the folder's lock (./lock.ts), boots the engine, and writes the attach file (./attach.ts): the
 *    port, the launch token, its pid and version, the modules it runs;
 *  - a later one finds the lock live, waits for the attach file of THAT holder, checks the engine answers with the
 *    token, and attaches: it never boots a second engine, so one process holds the folder's database, its job worker,
 *    and its admission queues (the memory guard's and the fleet's);
 *  - a lock left by a holder that died (SIGKILL) is taken over, and the next launcher boots the engine.
 *
 * The holder removes the attach file and the lock when it stops, and on `process.on('exit')` as well; only a kill
 * leaves them, and the next launcher takes them over.
 */
import { mkdir } from 'node:fs/promises';
import {
  ATTACH_MODE,
  attachUrl,
  readAttach,
  removeAttach,
  removeAttachSync,
  writeAttach,
  type AttachInfo,
} from './attach.ts';
import {
  AppFolderError,
  breakStaleLock,
  claimLock,
  judgeLock,
  ownRecord,
  readLock,
  STARTING_GRACE_MS,
  type HeldLock,
  type LockDeps,
  type LockRecord,
} from './lock.ts';

/** What a booted engine tells the folder. */
export interface BootedEngine {
  readonly port: number;
  /** LOCAL_TOKEN. */
  readonly token: string;
  readonly modules: readonly string[];
  stop(): Promise<void>;
}

/**
 * Seams for the proof's mutants (packages/cli/test/one-engine.test.ts) and nothing else: the app passes none.
 *  - `noLock`: boot without taking the lock (two launchers then boot two engines);
 *  - `attachMode`: the attach file's mode (0o644 makes it world-readable);
 *  - `anyVersion`: attach to an engine of another version (a client speaking to an engine it was not built for).
 */
export interface AppFolderSeams {
  readonly noLock?: boolean;
  readonly attachMode?: number;
  readonly anyVersion?: boolean;
}

/**
 * A launcher of one version never attaches to an engine of another: its client, its tool host and the engine's routes
 * and schema were built together. It is refused with what runs and what to do (the running engine is left alone: it
 * may be in the middle of someone's turn).
 */
export class EngineVersionError extends AppFolderError {
  readonly running: string;
  readonly wanted: string;
  readonly pid: number;
  constructor(running: string, wanted: string, pid: number, dir: string) {
    super(
      `the engine running for this app folder is version ${running} (pid ${String(pid)}), this launcher is ${wanted}: ` +
        `stop that launcher (the desktop app, a serve or another terminal) and launch again, or use the same version (${dir})`,
    );
    this.running = running;
    this.wanted = wanted;
    this.pid = pid;
  }
}

export interface OpenAppEngineOptions extends LockDeps {
  /** The app folder (the database's folder: core/secrets/app-secret.ts `appSecretDir`). */
  readonly dir: string;
  readonly version: string;
  /** Boots this process's engine; called only when it holds the folder. */
  readonly boot: () => Promise<BootedEngine>;
  /** How long a later launcher waits for the holder's attach file (default 60 s: a first boot migrates). */
  readonly attachTimeoutMs?: number;
  /** Tests: how the attach file is checked (default: `GET /v1/auth/session` with the token). */
  readonly probe?: (info: AttachInfo) => Promise<boolean>;
  readonly seams?: AppFolderSeams;
}

export type AppEngine =
  | {
      readonly role: 'holder';
      readonly dir: string;
      readonly attach: AttachInfo;
      readonly url: string;
      /** Stops the engine, then removes the attach file and the lock. Idempotent. */
      stop(): Promise<void>;
    }
  | {
      readonly role: 'attached';
      readonly dir: string;
      readonly attach: AttachInfo;
      readonly url: string;
      readonly holder: LockRecord;
    };

/** Whether the engine an attach file names answers with its token (an authenticated route of the local identity). */
export async function probeAttach(info: AttachInfo, timeoutMs = 2000): Promise<boolean> {
  try {
    const response = await fetch(`${attachUrl(info)}/v1/auth/session`, {
      headers: { authorization: `Bearer ${info.token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function becomeHolder(options: OpenAppEngineOptions, lock: HeldLock | null): Promise<AppEngine> {
  const { dir } = options;
  const record = lock?.record ?? ownRecord(options.version);
  let booted: BootedEngine;
  try {
    booted = await options.boot();
  } catch (error) {
    await lock?.release();
    throw error;
  }
  const attach: AttachInfo = {
    v: 1,
    port: booted.port,
    token: booted.token,
    pid: process.pid,
    instance: record.instance,
    version: options.version,
    modules: [...booted.modules],
  };
  const atExit = (): void => {
    removeAttachSync(dir, record.instance);
    lock?.releaseSync();
  };
  try {
    await writeAttach(dir, attach, options.seams?.attachMode ?? ATTACH_MODE);
  } catch (error) {
    await booted.stop().catch(() => undefined);
    await lock?.release();
    throw error;
  }
  process.on('exit', atExit);
  let stopping: Promise<void> | undefined;
  return {
    role: 'holder',
    dir,
    attach,
    url: attachUrl(attach),
    stop() {
      stopping ??= (async () => {
        process.off('exit', atExit);
        // The attach file goes first: nobody attaches to an engine that is stopping.
        await removeAttach(dir, record.instance);
        try {
          await booted.stop();
        } finally {
          await lock?.release();
        }
      })();
      return stopping;
    },
  };
}

/** Holds the folder and boots its engine, or attaches to the engine that already holds it. */
export async function openAppEngine(options: OpenAppEngineOptions): Promise<AppEngine> {
  const { dir } = options;
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (options.seams?.noLock === true) return becomeHolder(options, null);
  const probe = options.probe ?? ((info: AttachInfo) => probeAttach(info));
  const clock = options.now ?? Date.now;
  const attachTimeout = options.attachTimeoutMs ?? 60_000;
  for (let round = 0; round < 20; round += 1) {
    const claim = await claimLock(dir, options);
    if (claim.kind === 'holder') return becomeHolder(options, claim.lock);
    const { record } = claim;
    const deadline = clock() + attachTimeout;
    let retry = false;
    while (!retry) {
      const attach = await readAttach(dir);
      if (attach?.instance === record.instance && (await probe(attach))) {
        if (attach.version !== options.version && options.seams?.anyVersion !== true) {
          throw new EngineVersionError(attach.version, options.version, attach.pid, dir);
        }
        return { role: 'attached', dir, attach, url: attachUrl(attach), holder: record };
      }
      const seen = await readLock(dir, clock);
      if (seen?.record?.instance !== record.instance) {
        // The holder let go (or another launcher took a stale lock over): claim again.
        retry = true;
        continue;
      }
      if (judgeLock(seen, options) === 'stale') {
        await breakStaleLock(dir, seen.raw, clock);
        retry = true;
        continue;
      }
      if (clock() > deadline) {
        // Where the OS gives no start time (Windows), an alive pid may be another program that got the dead
        // holder's id: one that never answers past the grace is taken for stale. Where it does (Linux), the holder
        // is that very process, so it is starting or stuck: say so, never boot a second engine beside it.
        if (record.start === null && seen.ageMs > STARTING_GRACE_MS) {
          await breakStaleLock(dir, seen.raw, clock);
          retry = true;
          continue;
        }
        throw new AppFolderError(
          `another engine holds this app folder (pid ${String(record.pid)}) and does not answer (${dir})`,
        );
      }
      await pause(100);
    }
  }
  throw new AppFolderError(`the app folder's lock kept changing hands (${dir})`);
}
