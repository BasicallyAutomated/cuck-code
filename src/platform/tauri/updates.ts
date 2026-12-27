/**
 * The desktop app's updates (`Platform.updates`), over the four updater commands of src-tauri/src/updates.rs
 * (granted to the main window by src-tauri/capabilities/updates.json, desktop only). Loaded on first use by the
 * adapter, so nothing here runs (or ships in the first chunk) until the app asks for an update.
 *
 * The webview names a channel, never a URL: the feed and the signing key are Rust's (tauri.conf.json
 * `plugins.updater`). Failures reject with an Error whose message is the command's code (`UpdateErrorCode`).
 */
import { Channel, invoke } from '@tauri-apps/api/core';
import type { AvailableUpdate, PlatformUpdates, UpdateDownloadEvent, UpdateErrorCode } from '../types.ts';

/** What `update_download` streams (DownloadEvent in updates.rs). */
type NativeDownloadEvent =
  | { readonly event: 'started'; readonly contentLength: number | null }
  | { readonly event: 'progress'; readonly chunkLength: number }
  | { readonly event: 'finished' };

const ERROR_CODES: readonly UpdateErrorCode[] = ['not-configured', 'nothing-pending', 'failed'];

/** A command's rejection (a code string) as an Error; anything unexpected is `failed`. */
function toUpdateError(reason: unknown): Error {
  const code = ERROR_CODES.find((known) => known === reason) ?? 'failed';
  return new Error(code);
}

function toEvent(event: NativeDownloadEvent): UpdateDownloadEvent {
  switch (event.event) {
    case 'started':
      return { kind: 'started', totalBytes: event.contentLength };
    case 'progress':
      return { kind: 'progress', chunkBytes: event.chunkLength };
    case 'finished':
      return { kind: 'finished' };
  }
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (reason) {
    throw toUpdateError(reason);
  }
}

export function createTauriUpdates(): PlatformUpdates {
  return {
    check: (channel) => call<AvailableUpdate | null>('update_check', { channel }),
    download: async (onEvent) => {
      const channel = new Channel<NativeDownloadEvent>((event) => {
        onEvent(toEvent(event));
      });
      await call<null>('update_download', { onEvent: channel });
    },
    install: () => call<null>('update_install').then(() => undefined),
    restart: () => call<null>('update_restart').then(() => undefined),
  };
}
