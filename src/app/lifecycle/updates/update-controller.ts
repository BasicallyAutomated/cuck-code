/**
 * The desktop app's update flow (CAPABILITIES.lifecycle.autoUpdate), one per app: check the chosen channel's feed →
 * download and verify a newer release in the background → "ready" → install and restart when the user says so.
 * Platform-agnostic glue over `Platform.updates` (src/platform); what it looks like is the library's UpdateStatus
 * (settings) and a toast (UpdatePrompt).
 *
 * Failures are quiet: an automatic check that fails only shows as `failed` in settings and a content-free log line
 * (`update.failed code=…`); a build without an update key or feed is `unavailable`.
 */
import type { PlatformStorage, PlatformUpdates, UpdateChannel, UpdateErrorCode } from '../../../platform/index.ts';
import type { UpdateStatusState } from '@cuckcode/ui';

/** Device-local: the user's channel (absent = stable). */
export const UPDATE_CHANNEL_KEY = 'app.updates.channel';
export const UPDATE_CHANNELS: readonly UpdateChannel[] = ['stable', 'beta'];

/** How often a running app looks again (it also looks once at start). */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

export function readUpdateChannel(storage: PlatformStorage): UpdateChannel {
  const stored = storage.get(UPDATE_CHANNEL_KEY);
  return UPDATE_CHANNELS.find((channel) => channel === stored) ?? 'stable';
}

export interface UpdateControllerOptions {
  readonly updates: PlatformUpdates;
  readonly storage: PlatformStorage;
  readonly currentVersion: string;
  readonly log: (level: 'info' | 'warn', event: string, fields?: Readonly<Record<string, string>>) => void;
}

export interface UpdateController {
  readonly state: () => UpdateStatusState;
  readonly subscribe: (listener: () => void) => () => void;
  /** Checks, and downloads what it finds. Does nothing while an update waits; during a check, waits for it. */
  check(): Promise<void>;
  /** Installs the downloaded update and restarts into it (`ready` only). */
  restart(): Promise<void>;
  /**
   * The update, now (the "Update required" screen): checks and downloads unless an update already waits (a running
   * check is waited for), then installs and restarts. False when there is nothing to install: no newer release, a
   * failure, a build without updates.
   */
  updateNow(): Promise<boolean>;
  channel(): UpdateChannel;
  /** Saves the user's channel; the next check asks that channel's feed. */
  setChannel(channel: UpdateChannel): void;
}

const ERROR_CODES: readonly UpdateErrorCode[] = ['not-configured', 'nothing-pending', 'failed'];

function errorCode(error: unknown): UpdateErrorCode {
  const message = error instanceof Error ? error.message : '';
  return ERROR_CODES.find((code) => code === message) ?? 'failed';
}

/** Steps during which a new check would trip over the running one. */
const BUSY: ReadonlySet<UpdateStatusState['kind']> = new Set(['checking', 'downloading', 'ready', 'installing']);

export function createUpdateController(options: UpdateControllerOptions): UpdateController {
  const { updates, storage, currentVersion, log } = options;
  const listeners = new Set<() => void>();
  let state: UpdateStatusState = { kind: 'idle', currentVersion };
  // The check in flight (with its download), so a second caller can wait for it.
  let running: Promise<void> | null = null;

  const set = (next: UpdateStatusState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  const fail = (error: unknown): void => {
    const code = errorCode(error);
    log('warn', 'update.failed', { code });
    set(code === 'not-configured' ? { kind: 'unavailable' } : { kind: 'failed' });
  };

  const runCheck = async (): Promise<void> => {
    set({ kind: 'checking' });
    try {
      const update = await updates.check(readUpdateChannel(storage));
      if (update === null) {
        set({ kind: 'upToDate', currentVersion });
        return;
      }
      const { version } = update;
      let loadedBytes = 0;
      let totalBytes: number | null = null;
      set({ kind: 'downloading', version, loadedBytes, totalBytes });
      await updates.download((event) => {
        if (event.kind === 'started') totalBytes = event.totalBytes;
        else if (event.kind === 'progress') loadedBytes += event.chunkBytes;
        else return;
        set({ kind: 'downloading', version, loadedBytes, totalBytes });
      });
      log('info', 'update.ready', { version });
      set({ kind: 'ready', version });
    } catch (error) {
      fail(error);
    }
  };
  const check = (): Promise<void> => {
    if (running !== null) return running;
    if (BUSY.has(state.kind) || state.kind === 'unavailable') return Promise.resolve();
    running = runCheck().finally(() => {
      running = null;
    });
    return running;
  };
  const restart = async (): Promise<void> => {
    if (state.kind !== 'ready') return;
    set({ kind: 'installing', version: state.version });
    try {
      await updates.install();
      await updates.restart();
    } catch (error) {
      fail(error);
    }
  };
  // Read through a call: `state` changes while the steps below are awaited.
  const now = (): UpdateStatusState['kind'] => state.kind;

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    check,
    restart,
    async updateNow() {
      if (now() === 'installing') return true;
      if (now() !== 'ready') await check();
      if (now() !== 'ready') return false;
      await restart();
      return now() === 'installing';
    },
    channel: () => readUpdateChannel(storage),
    setChannel(channel) {
      storage.set(UPDATE_CHANNEL_KEY, channel);
      // A finished check spoke for the other channel: offer a fresh one.
      if (state.kind === 'upToDate' || state.kind === 'failed') set({ kind: 'idle', currentVersion });
    },
  };
}

const controllers = new WeakMap<PlatformUpdates, UpdateController>();

/** The app's one controller for these updates (the prompt and the settings section share it). */
export function updateControllerFor(options: UpdateControllerOptions): UpdateController {
  let controller = controllers.get(options.updates);
  if (controller === undefined) {
    controller = createUpdateController(options);
    controllers.set(options.updates, controller);
  }
  return controller;
}
