/**
 * The desktop app's `Platform.localTools` over local mode's commands (src/platform/tauri/local-tools.ts): the webview
 * names a project and a picker title (never a path), calls stream their events through an IPC channel, an abort
 * becomes `local_cancel`, and failures become their bare code.
 */
import { describe, expect, it, vi } from 'vitest';
import type { LocalSessionEvent } from '../../../src/platform/index.ts';
import type { CallEvent } from '../../../packages/tool-host/src/protocol/index.ts';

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

const { createTauriLocalTools } = await import('../../../src/platform/tauri/local-tools.ts');

interface Channel {
  readonly onmessage: (message: unknown) => void;
}

const HELLO = { protocol: '1.0', host: { name: 'desktop-local-host', version: '1.0.0', platform: 'linux' } };

describe('createTauriLocalTools', () => {
  it('grants through the native picker: a project id and a title, never a path', async () => {
    native.invoke.mockResolvedValueOnce(null);
    await expect(createTauriLocalTools().grant('proj-1', 'Choose a folder')).resolves.toBeNull();
    expect(native.invoke).toHaveBeenLastCalledWith('local_grant_folder', {
      projectId: 'proj-1',
      title: 'Choose a folder',
    });
  });

  it('opens a session, relays its events, runs calls with their own event channel and cancels on abort', async () => {
    const sessionEvents: LocalSessionEvent[] = [];
    native.invoke.mockImplementationOnce((_command, args) => {
      (args?.['onEvent'] as Channel).onmessage({ kind: 'pty.output', ptyId: 'pty-1', data: 'hi' });
      return Promise.resolve({ handle: 'local-1', hello: HELLO });
    });
    const session = await createTauriLocalTools().open('proj-1', (event) => sessionEvents.push(event));
    expect(session.hello).toEqual(HELLO);
    expect(sessionEvents).toEqual([{ kind: 'pty.output', ptyId: 'pty-1', data: 'hi' }]);

    const callEvents: CallEvent[] = [];
    const controller = new AbortController();
    let finish: (value: unknown) => void = () => undefined;
    native.invoke.mockImplementation((command, args) => {
      if (command === 'local_call') {
        (args?.['onEvent'] as Channel).onmessage({ kind: 'output', stream: 'stdout', data: 'ok\n' });
        return new Promise((resolve) => (finish = resolve));
      }
      return Promise.resolve(null);
    });
    const running = session.call(
      { id: 'c1', tool: 'cmd.run', input: { command: 'echo ok' } },
      {
        signal: controller.signal,
        onEvent: (event) => callEvents.push(event),
      },
    );
    controller.abort();
    finish({ ok: true, output: { termination: 'cancelled' } });
    await expect(running).resolves.toEqual({ ok: true, output: { termination: 'cancelled' } });
    expect(callEvents).toEqual([{ kind: 'output', stream: 'stdout', data: 'ok\n' }]);
    expect(native.invoke).toHaveBeenCalledWith('local_cancel', { handle: 'local-1', callId: 'c1' });
    expect(native.invoke).toHaveBeenCalledWith(
      'local_call',
      expect.objectContaining({
        handle: 'local-1',
        call: { id: 'c1', tool: 'cmd.run', input: { command: 'echo ok' } },
      }),
    );

    await session.answer('perm-1', 'allow_once');
    expect(native.invoke).toHaveBeenLastCalledWith('local_permission_reply', {
      handle: 'local-1',
      requestId: 'perm-1',
      decision: 'allow_once',
    });
    await session.close();
    expect(native.invoke).toHaveBeenLastCalledWith('local_close', { handle: 'local-1' });
    native.invoke.mockReset();
  });

  it('rejects with the command’s code, and `failed` for anything else', async () => {
    native.invoke.mockRejectedValueOnce('too-broad');
    await expect(createTauriLocalTools().grant('proj-1', 'x')).rejects.toThrow('too-broad');
    native.invoke.mockRejectedValueOnce(new Error('ipc broke'));
    await expect(createTauriLocalTools().folders()).rejects.toThrow('failed');
  });
});
