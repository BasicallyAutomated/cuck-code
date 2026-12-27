/**
 * The server workspace backend's live data (src/features/code/backend/server-backend.ts) over a fake ApiClient: one
 * realtime subscription fanned out to terminals, test runs, command output, diagnostics, file changes and the
 * language-server answers; output that arrives before a stream is registered is kept; dispose closes everything.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../../src/api/index.ts';
import type { ApiEvent, CodeTestRun, RealtimeAction } from '../../../../src/api/contract/index.ts';
import { createServerWorkspace, LSP_TIMEOUT_MS } from '../../../../src/features/code/backend/server-backend.ts';
import { INPUT_COALESCE_MS } from '../../../../src/app/code/terminal/follow-terminal.ts';

afterEach(() => {
  vi.useRealTimers();
});

const RUN: CodeTestRun = {
  id: 'run-1',
  projectId: 'p',
  command: 'pnpm test',
  status: 'running',
  summary: { total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0 },
  suites: [],
  startedAt: '2026-10-16T00:00:00.000Z',
  finishedAt: null,
};

function fakeApi() {
  const listeners = new Set<(event: ApiEvent) => void>();
  const unsubscribe = vi.fn();
  const api = {
    subscribe: vi.fn((next: (event: ApiEvent) => void) => {
      listeners.add(next);
      return () => {
        listeners.delete(next);
        unsubscribe();
      };
    }),
    sendRealtime: vi.fn((_action: RealtimeAction) => undefined),
    openCodeTerminal: vi.fn(() =>
      Promise.resolve({
        id: 'pty-1',
        projectId: 'p',
        shell: 'sh',
        cols: 80,
        rows: 24,
        status: 'open',
        exitCode: null,
        createdAt: '',
      }),
    ),
    closeCodeTerminal: vi.fn(() => Promise.resolve({})),
    startCodeTestRun: vi.fn(() => Promise.resolve(RUN)),
    getCodeTestRun: vi.fn(() =>
      Promise.resolve({ ...RUN, status: 'passed', summary: { ...RUN.summary, total: 1, passed: 1 } }),
    ),
    cancelCodeTestRun: vi.fn(() => Promise.resolve({ ...RUN, status: 'cancelled' })),
    getCodeDiagnostics: vi.fn(() => Promise.resolve({ diagnostics: [] })),
  };
  const emit = (event: ApiEvent): void => {
    for (const listener of [...listeners]) listener(event);
  };
  return { api: api as unknown as ApiClient, raw: api, emit, unsubscribe };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the server workspace backend', () => {
  it('a terminal follows its output by offset: replay first, repeats dropped, a gap and a reconnect asked again', async () => {
    const { api, raw, emit } = fakeApi();
    const backend = createServerWorkspace({ api, projectId: 'p', languageServer: false });
    const terminal = await backend.openTerminal({ cols: 80, rows: 24 });
    const attach = (fromOffset: number) => ({
      type: 'code.terminal.attach',
      projectId: 'p',
      terminalId: 'pty-1',
      fromOffset,
    });
    expect(raw.sendRealtime).toHaveBeenLastCalledWith(attach(0));
    // The replay of what the shell printed before the subscription.
    emit({ type: 'code.terminal.output', terminalId: 'pty-1', offset: 0, data: '$ ' });
    expect(terminal.scrollback()).toBe('$ ');
    const chunks: string[] = [];
    terminal.output.subscribe((data) => chunks.push(data));
    emit({ type: 'code.terminal.output', terminalId: 'pty-1', offset: 2, data: 'ls\n' });
    emit({ type: 'code.terminal.output', terminalId: 'pty-1', offset: 0, data: '$ ' });
    emit({ type: 'code.terminal.output', terminalId: 'other', offset: 5, data: 'not mine' });
    expect(chunks).toEqual(['ls\n']);
    // A gap: not applied, asked for again from what is held.
    emit({ type: 'code.terminal.output', terminalId: 'pty-1', offset: 9, data: 'later' });
    expect(chunks).toEqual(['ls\n']);
    expect(raw.sendRealtime).toHaveBeenLastCalledWith(attach(5));
    emit({ type: 'code.terminal.output', terminalId: 'pty-1', offset: 5, data: 'abcd' });
    emit({ type: 'code.terminal.output', terminalId: 'pty-1', offset: 9, data: 'later' });
    expect(chunks.join('')).toBe('ls\nabcdlater');
    // The connection comes back: the terminal re-attaches from its offset.
    emit({ type: 'realtime.status', status: 'reconnecting' });
    terminal.input('x');
    expect(raw.sendRealtime).not.toHaveBeenLastCalledWith(expect.objectContaining({ type: 'code.terminal.input' }));
    emit({ type: 'realtime.status', status: 'open' });
    expect(raw.sendRealtime).toHaveBeenCalledWith(attach(14));
    // What was typed while down is sent once it is open (after the keystroke coalescing).
    await new Promise((resolve) => setTimeout(resolve, INPUT_COALESCE_MS * 3));
    expect(raw.sendRealtime).toHaveBeenCalledWith({
      type: 'code.terminal.input',
      projectId: 'p',
      terminalId: 'pty-1',
      data: 'x',
    });
    terminal.resize(100, 30);
    expect(raw.sendRealtime).toHaveBeenCalledWith({
      type: 'code.terminal.resize',
      projectId: 'p',
      terminalId: 'pty-1',
      cols: 100,
      rows: 30,
    });
    const exited = vi.fn();
    terminal.onExit(exited);
    emit({ type: 'code.terminal.exit', terminalId: 'pty-1', offset: 14, exitCode: 0 });
    expect(exited).toHaveBeenCalledWith(0);
  });

  it('keystrokes typed together go as one input action (the realtime connection drops a flood)', async () => {
    const { api, raw } = fakeApi();
    const backend = createServerWorkspace({ api, projectId: 'p', languageServer: false });
    const terminal = await backend.openTerminal({ cols: 80, rows: 24 });
    for (const key of 'echo hi\r') terminal.input(key);
    await new Promise((resolve) => setTimeout(resolve, INPUT_COALESCE_MS * 3));
    const inputs = raw.sendRealtime.mock.calls.flatMap(([action]) =>
      action.type === 'code.terminal.input' ? [action.data] : [],
    );
    expect(inputs).toEqual(['echo hi\r']);
  });

  it('a reset starts the screen over and keeps following; a terminal that is gone reports an exit', async () => {
    const { api, emit } = fakeApi();
    const backend = createServerWorkspace({ api, projectId: 'p', languageServer: false });
    const terminal = await backend.openTerminal({ cols: 80, rows: 24 });
    const shown: string[] = [];
    terminal.output.subscribe((data) => shown.push(data));
    emit({ type: 'code.terminal.reset', terminalId: 'pty-1', offset: 100 });
    emit({ type: 'code.terminal.output', terminalId: 'pty-1', offset: 100, data: 'tail' });
    // The screen starts over (ESC c) and the view keeps following.
    expect(shown).toEqual(['\u001bc', 'tail']);
    expect(terminal.scrollback()).toBe('\u001bctail');
    const exited = vi.fn();
    terminal.onExit(exited);
    emit({ type: 'code.terminal.gone', terminalId: 'pty-1' });
    expect(exited).toHaveBeenCalledWith(null);
  });

  it('a test run counts its cases as they finish, then takes the final run on exit', async () => {
    const { api, emit } = fakeApi();
    const backend = createServerWorkspace({ api, projectId: 'p', languageServer: false });
    const run = await backend.runTests();
    const updates: CodeTestRun[] = [];
    run.subscribe((next) => updates.push(next));
    emit({
      type: 'code.test',
      runId: 'run-1',
      testCase: { name: 'a', fullName: 'a', status: 'failed', durationMs: 1 },
    });
    expect(run.current().summary).toMatchObject({ total: 1, failed: 1 });
    emit({ type: 'code.output', streamId: 'run-1', seq: 1, stream: 'stdout', data: 'ok\n' });
    expect(run.log()).toBe('ok\n');
    emit({ type: 'code.exit', streamId: 'run-1', exitCode: 0 });
    await settle();
    expect(run.current().status).toBe('passed');
    expect(updates.at(-1)?.status).toBe('passed');
  });

  it('command output replays what its stream wrote so far', () => {
    const { api, emit } = fakeApi();
    const backend = createServerWorkspace({ api, projectId: 'p', languageServer: false });
    emit({ type: 'code.output', streamId: 'cmd-1', seq: 1, stream: 'stdout', data: 'one ' });
    const chunks: string[] = [];
    backend.commandOutput('cmd-1')?.subscribe((data) => chunks.push(data));
    emit({ type: 'code.output', streamId: 'cmd-1', seq: 2, stream: 'stdout', data: 'two' });
    expect(chunks).toEqual(['one ', 'two']);
  });

  it('language: off means no proxy at all; on, diagnostics and file changes arrive for this project only', () => {
    expect(createServerWorkspace({ api: fakeApi().api, projectId: 'p', languageServer: false }).language).toBeNull();
    const { api, emit } = fakeApi();
    const backend = createServerWorkspace({ api, projectId: 'p', languageServer: true });
    const diagnostics = vi.fn();
    const changed = vi.fn();
    backend.language?.onDiagnostics(diagnostics);
    backend.onFilesChanged(changed);
    emit({ type: 'code.diagnostics', projectId: 'other', path: 'a.ts', diagnostics: [] });
    emit({ type: 'code.diagnostics', projectId: 'p', path: 'a.ts', diagnostics: [] });
    emit({ type: 'code.files.changed', projectId: 'p', paths: ['a.ts'] });
    expect(diagnostics).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledWith(['a.ts']);
  });

  it('a language-server request is answered by its response, or by nothing after the timeout', async () => {
    vi.useFakeTimers();
    const { api, raw, emit } = fakeApi();
    const backend = createServerWorkspace({ api, projectId: 'p', languageServer: true });
    const hover = backend.language?.request('hover', 'a.ts', { line: 0, character: 1 });
    const action = raw.sendRealtime.mock.calls.flatMap(([sent]) => (sent.type === 'code.lsp.request' ? [sent] : []))[0];
    if (action === undefined) throw new Error('no code.lsp.request was sent');
    emit({
      type: 'code.lsp.response',
      requestId: action.requestId,
      result: { kind: 'hover', contents: 'add(a, b)', range: null },
      error: null,
    });
    await expect(hover).resolves.toEqual({ kind: 'hover', contents: 'add(a, b)', range: null });
    const silent = backend.language?.request('definition', 'a.ts', { line: 0, character: 1 });
    await vi.advanceTimersByTimeAsync(LSP_TIMEOUT_MS);
    await expect(silent).resolves.toBeNull();
  });

  it('a (re)opened connection hears every open document again, at its latest version; a closed one is forgotten', () => {
    const { api, raw, emit } = fakeApi();
    const backend = createServerWorkspace({ api, projectId: 'p', languageServer: true });
    backend.language?.open('a.ts', 'one', 1);
    backend.language?.change('a.ts', 'two', 2);
    backend.language?.open('b.ts', 'bee', 1);
    backend.language?.close('b.ts');
    raw.sendRealtime.mockClear();
    emit({ type: 'realtime.status', status: 'reconnecting' });
    expect(raw.sendRealtime).not.toHaveBeenCalled();
    emit({ type: 'realtime.status', status: 'open' });
    expect(raw.sendRealtime.mock.calls).toEqual([
      [{ type: 'code.lsp.open', projectId: 'p', path: 'a.ts', text: 'two', version: 2 }],
    ]);
  });

  it('dispose closes its terminals, cancels running runs and drops the subscription', async () => {
    const { api, raw, unsubscribe } = fakeApi();
    const backend = createServerWorkspace({ api, projectId: 'p', languageServer: false });
    await backend.openTerminal({ cols: 80, rows: 24 });
    await backend.runTests();
    await backend.dispose();
    await backend.dispose();
    expect(raw.closeCodeTerminal).toHaveBeenCalledTimes(1);
    expect(raw.cancelCodeTestRun).toHaveBeenCalledTimes(1);
    // The backend's subscription and its terminal link's.
    expect(unsubscribe).toHaveBeenCalledTimes(2);
  });
});
