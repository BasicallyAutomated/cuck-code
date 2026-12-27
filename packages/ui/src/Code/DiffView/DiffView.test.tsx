/**
 * DiffView's shell (jsdom), with the engine mocked: the fallback, the header (which side is which, the layout
 * switch; unified on compact layouts), how the view is rebuilt for a new layout, and the hunk slots the engine hands
 * back, filled with HunkActions through portals. The real merge view runs in DiffView.browser.test.tsx.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { FileEditHunk } from '../../types.ts';
import type { DiffViewCallbacks, DiffViewConfig, HunkSlot } from './runtime.ts';

const engine = vi.hoisted(() => {
  const created: { config: DiffViewConfig; callbacks: { current: DiffViewCallbacks } }[] = [];
  const slots: (readonly HunkSlot[])[] = [];
  const languages: (string | null)[] = [];
  const destroy = vi.fn();
  return { created, slots, languages, destroy };
});

vi.mock('./runtime.ts', () => ({
  createDiffView: (_parent: HTMLElement, config: DiffViewConfig, callbacks: { current: DiffViewCallbacks }) => {
    engine.created.push({ config, callbacks });
    return {
      views: [],
      setLanguage: (language: string | null) => engine.languages.push(language),
      setSlots: (slots: readonly HunkSlot[]) => engine.slots.push(slots),
      destroy: engine.destroy,
    };
  },
}));

const { DiffView } = await import('./DiffView.tsx');

const LABEL = t('gallery.codingEditor.diffView.label');
const HUNKS: readonly FileEditHunk[] = [
  { index: 0, decision: 'pending', oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [' a', '-b', '+c'] },
  { index: 1, decision: 'accepted', oldStart: 9, oldLines: 1, newStart: 9, newLines: 2, lines: [' x', '+y'] },
];

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-layout');
});
beforeEach(() => {
  engine.created.length = 0;
  engine.slots.length = 0;
  engine.languages.length = 0;
  engine.destroy.mockClear();
});

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('DiffView', () => {
  it('builds a split view with both sides named, the language and a slot per hunk', async () => {
    render(<DiffView label={LABEL} original={'a\nb'} modified={'a\nc'} language="python" hunks={HUNKS} />);
    await settle();
    const config = engine.created.at(-1)?.config;
    expect(config).toMatchObject({
      original: 'a\nb',
      modified: 'a\nc',
      layout: 'split',
      collapseUnchanged: true,
      originalLabel: t('ui.code.diff.sideLabel', { side: t('ui.code.diff.original'), label: LABEL }),
      modifiedLabel: t('ui.code.diff.sideLabel', { side: t('ui.code.diff.modified'), label: LABEL }),
    });
    expect(engine.languages.at(-1)).toBe('python');
    // A slot above each hunk's first changed line.
    expect(engine.slots.at(-1)).toEqual([
      { index: 0, line: 2 },
      { index: 1, line: 10 },
    ]);
    expect(screen.getByText(t('ui.code.diff.original'))).toBeInTheDocument();
  });

  it('fills the slots the engine hands back with each hunk’s decision controls', async () => {
    const onHunkDecision = vi.fn();
    render(<DiffView label={LABEL} original="a" modified="b" hunks={HUNKS} onHunkDecision={onHunkDecision} />);
    await settle();
    const callbacks = engine.created.at(-1)?.callbacks;
    const first = document.createElement('div');
    const second = document.createElement('div');
    document.body.append(first, second);
    act(() => {
      callbacks?.current.onSlot(0, first);
      callbacks?.current.onSlot(1, second);
    });
    expect(first).toHaveTextContent(t('ui.code.diff.hunkHeading.other', { start: '1', end: '2' }));
    await userEvent.click(screen.getByRole('button', { name: t('ui.code.diff.accept') }));
    expect(onHunkDecision).toHaveBeenCalledWith(0, 'accepted');
    expect(second).toHaveTextContent(t('ui.code.diff.decision.accepted'));
    act(() => {
      callbacks?.current.onSlot(0, null);
    });
    expect(first).toBeEmptyDOMElement();
    first.remove();
    second.remove();
  });

  it('switches layout with its own control, rebuilding the view', async () => {
    const onLayoutChange = vi.fn();
    render(<DiffView label={LABEL} original="a" modified="b" onLayoutChange={onLayoutChange} />);
    await settle();
    await userEvent.click(screen.getByRole('button', { name: t('ui.code.diff.unified') }));
    await settle();
    expect(onLayoutChange).toHaveBeenCalledWith('unified');
    expect(engine.created.at(-1)?.config.layout).toBe('unified');
    expect(engine.created.at(-1)?.config.modifiedLabel).toBe(LABEL);
    expect(engine.destroy).toHaveBeenCalled();
  });

  it('starts unified on compact layouts, and hides the switch when the caller fixes the layout', async () => {
    document.documentElement.setAttribute('data-layout', 'compact');
    const { unmount } = render(<DiffView label={LABEL} original="a" modified="b" />);
    await settle();
    expect(engine.created.at(-1)?.config.layout).toBe('unified');
    unmount();
    render(<DiffView label={LABEL} original="a" modified="b" layout="split" />);
    await settle();
    expect(screen.queryByRole('group', { name: t('ui.code.diff.layout') })).toBeNull();
    expect(engine.created.at(-1)?.config.layout).toBe('split');
  });
});
