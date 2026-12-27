/**
 * The desktop app's `Platform.updates` over the updater commands (src/platform/tauri/updates.ts): the webview sends a
 * channel name (never a URL), progress arrives through an IPC channel, and failures become their bare code.
 */
import { describe, expect, it, vi } from 'vitest';
import type { UpdateDownloadEvent } from '../../../src/platform/index.ts';

const native = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: native.invoke,
  Channel: class<T> {
    readonly onmessage: (message: T) => void;
    constructor(onmessage: (message: T) => void) {
      this.onmessage = onmessage;
    }
  },
}));

const { createTauriUpdates } = await import('../../../src/platform/tauri/updates.ts');

describe('createTauriUpdates', () => {
  it('checks a channel by name', async () => {
    const release = { version: '2.5.0', currentVersion: '2.4.0', date: null, notes: null };
    native.invoke.mockResolvedValueOnce(release);
    await expect(createTauriUpdates().check('beta')).resolves.toEqual(release);
    expect(native.invoke).toHaveBeenLastCalledWith('update_check', { channel: 'beta' });
  });

  it('streams download progress as platform events', async () => {
    native.invoke.mockImplementationOnce((_command, args) => {
      const channel = args?.['onEvent'] as { onmessage: (message: unknown) => void };
      channel.onmessage({ event: 'started', contentLength: 10 });
      channel.onmessage({ event: 'progress', chunkLength: 10 });
      channel.onmessage({ event: 'finished' });
      return Promise.resolve(null);
    });
    const events: UpdateDownloadEvent[] = [];
    await createTauriUpdates().download((event) => events.push(event));
    expect(events).toEqual([
      { kind: 'started', totalBytes: 10 },
      { kind: 'progress', chunkBytes: 10 },
      { kind: 'finished' },
    ]);
  });

  it('installs and restarts through their commands', async () => {
    native.invoke.mockResolvedValue(null);
    const updates = createTauriUpdates();
    await updates.install();
    await updates.restart();
    expect(native.invoke.mock.calls.slice(-2).map(([command]) => command)).toEqual([
      'update_install',
      'update_restart',
    ]);
  });

  it('rejects with the command’s code, and `failed` for anything else', async () => {
    native.invoke.mockRejectedValueOnce('not-configured');
    await expect(createTauriUpdates().check('stable')).rejects.toThrow('not-configured');
    native.invoke.mockRejectedValueOnce(new Error('ipc broke: /home/someone/secret'));
    await expect(createTauriUpdates().install()).rejects.toThrow(/^failed$/);
  });
});
