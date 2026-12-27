/**
 * The Terminal shell with a fake engine (jsdom has no layout or canvas; the real xterm runs in
 * Terminal.browser.test.tsx): buffering before the engine starts, the order of output, the source subscription, the
 * handle, read-only, copying and the link policy.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { resetAnnouncerForTests } from '../../Announcer/store.ts';
import type { TerminalHandle, TerminalSource, UiHost } from '../../types.ts';
import { UiHostContext } from '../../UiProvider/host.ts';
import type { TerminalEngine, TerminalEngineOptions } from './runtime.ts';

const engines: { options: TerminalEngineOptions; written: string[]; engine: TerminalEngine }[] = [];
let gate: Promise<void> = Promise.resolve();
let failNext = false;
/** One gated loader per real loader and test (cleared below, so a test starts with no cached engine). */
const gated = vi.hoisted(() => new Map<unknown, () => Promise<unknown>>());

vi.mock('./runtime.ts', () => ({
  createTerminalEngine: (_host: HTMLElement, options: TerminalEngineOptions): TerminalEngine => {
    const written: string[] = [];
    const engine: TerminalEngine = {
      write: vi.fn((data: string) => {
        written.push(data);
      }),
      clear: vi.fn(),
      focus: vi.fn(),
      selection: vi.fn(() => 'selected text'),
      update: vi.fn(),
      dispose: vi.fn(),
    };
    engines.push({ options, written, engine });
    return engine;
  },
}));

// The real chunk import resolves at once; `gate` lets a test hold the engine back, `failNext` fail one load.
vi.mock('../../lib/lazy-module.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../lib/lazy-module.ts')>();
  return {
    ...original,
    useLazyModule: (load: () => Promise<unknown>) => {
      let wrapped = gated.get(load);
      if (wrapped === undefined) {
        wrapped = () => {
          if (!failNext) return gate.then(load);
          failNext = false;
          return Promise.reject(new Error('chunk failed'));
        };
        gated.set(load, wrapped);
      }
      return original.useLazyModule(wrapped);
    },
  };
});

const { Terminal } = await import('./Terminal.tsx');

beforeEach(() => {
  engines.length = 0;
  gate = Promise.resolve();
  failNext = false;
  gated.clear();
  resetAnnouncerForTests();
});
afterEach(cleanup);

const label = t('gallery.codingTerminal.terminal.label');

function fakeSource(): TerminalSource & { emit: (data: string) => void; listeners: number } {
  const listeners = new Set<(data: string) => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(data) {
      for (const listener of listeners) listener(data);
    },
    get listeners() {
      return listeners.size;
    },
  };
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

describe('Terminal', () => {
  it('is a named group, busy with a fallback until its engine starts', async () => {
    let open: () => void = () => undefined;
    gate = new Promise((resolve) => {
      open = resolve;
    });
    render(<Terminal label={label} />);
    const group = screen.getByRole('group', { name: label });
    expect(group).toHaveAttribute('aria-busy', 'true');
    expect(group).toHaveAttribute('data-lazy-pending');
    open();
    await settle();
    expect(group).not.toHaveAttribute('aria-busy');
    expect(group).not.toHaveAttribute('data-lazy-pending');
    expect(engines).toHaveLength(1);
  });

  it('writes initialOutput first, then what arrived while loading, then live output', async () => {
    let open: () => void = () => undefined;
    gate = new Promise((resolve) => {
      open = resolve;
    });
    const source = fakeSource();
    const ref = createRef<TerminalHandle>();
    render(<Terminal label={label} ref={ref} source={source} initialOutput="$ " />);
    source.emit('early ');
    ref.current?.write('handle ');
    open();
    await settle();
    source.emit('live');
    expect(engines[0]?.written).toEqual(['$ ', 'early ', 'handle ', 'live']);
  });

  it('unsubscribes from its source and disposes the engine on unmount', async () => {
    const source = fakeSource();
    const { unmount } = render(<Terminal label={label} source={source} />);
    await settle();
    expect(source.listeners).toBe(1);
    unmount();
    expect(source.listeners).toBe(0);
    expect(vi.mocked(engines[0]?.engine.dispose)).toHaveBeenCalled();
  });

  it('is read-only without onInput, and passes input and sizes to the latest callbacks', async () => {
    const onInput = vi.fn();
    const onResize = vi.fn();
    const { rerender } = render(<Terminal label={label} />);
    await settle();
    expect(engines[0]?.options.readOnly).toBe(true);
    rerender(<Terminal label={label} onInput={onInput} onResize={onResize} />);
    await settle();
    expect(vi.mocked(engines[0]?.engine.update)).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: false }));
    engines[0]?.options.onInput('ls\r');
    engines[0]?.options.onResize({ cols: 80, rows: 24 });
    expect(onInput).toHaveBeenCalledWith('ls\r');
    expect(onResize).toHaveBeenCalledWith({ cols: 80, rows: 24 });
  });

  it('opens links through the host (the external-link policy) and copies the selection through it', async () => {
    const copyText = vi.fn<UiHost['copyText']>(() => Promise.resolve(true));
    const openExternal = vi.fn<UiHost['openExternal']>(() => Promise.resolve(true));
    const ref = createRef<TerminalHandle>();
    render(
      <UiHostContext value={{ copyText, openExternal }}>
        <Terminal label={label} ref={ref} />
      </UiHostContext>,
    );
    await settle();
    engines[0]?.options.onLink('https://example.com/docs');
    expect(openExternal).toHaveBeenCalledWith('https://example.com/docs');
    engines[0]?.options.onCopy('from the shortcut');
    expect(copyText).toHaveBeenCalledWith('from the shortcut');
    await expect(ref.current?.copySelection()).resolves.toBe(true);
    expect(copyText).toHaveBeenLastCalledWith('selected text');
  });

  it('shows a retry when the engine chunk fails to load', async () => {
    failNext = true;
    render(<Terminal label={label} />);
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent(t('ui.code.terminal.loadFailed'));
    act(() => {
      screen.getByRole('button', { name: t('errors.retry') }).click();
    });
    await settle();
    expect(engines).toHaveLength(1);
  });
});
