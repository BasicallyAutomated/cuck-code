/**
 * MarkdownBlocks' render cost and per-row bounds (jsdom):
 *  - a streaming patch re-renders only the segment that changed (the last), however long the reply, so the
 *    per-patch work stays O(changed) (render probes count each segment's commits);
 *  - a closing fence's highlight upgrade mounts the highlighted chunk as one new subtree inside a block box of
 *    its own; unchanged chunks keep their DOM nodes;
 *  - per-row bounds (MarkdownRowBoundsContext): a finished message over the block or node budget shows its
 *    first items and a disclosure button (aria-expanded / aria-controls) whose state survives remounts; a
 *    reply that streamed past a limit stays expanded.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CopyText } from '../../../src/copy/index.ts';
import { getRenderCounts, resetRenderCounts } from '../../../src/dev/probes.ts';
import { SEGMENT_ORDINALS } from '../../../src/app/markdown/MarkdownBlocks.tsx';
import { convertBlock } from '../../../src/app/markdown/convert.ts';
import {
  DEFAULT_ROW_BOUNDS,
  MarkdownBlocks,
  MarkdownRowBoundsContext,
  MarkdownUiStateContext,
  type MarkdownRowBounds,
  type MarkdownUiState,
  type RenderedBlock,
  type RenderedMessage,
} from '../../../src/app/markdown/index.ts';
import { DocBuilder, idPrefixFor } from '../../../src/workers/markdown/blocks.ts';
import { createPipeline } from '../../../src/workers/markdown/pipeline.ts';
import styles from '../../../src/app/markdown/markdown.module.css';
import { UiProvider } from '@cuckcode/ui';
import { STRINGS } from './helpers.ts';

afterEach(() => {
  cleanup();
});

function paragraph(ordinal: number, text = `Paragraph ${String(ordinal)}.`, cost = 2): RenderedBlock {
  return { ordinal, element: createElement('p', null, text), stable: true, codeTexts: [], cost };
}

function message(blocks: readonly RenderedBlock[], streaming = false, rev = 1): RenderedMessage {
  return { key: 'row', status: 'ready', rev, blocks, plainText: '', streaming };
}

const wrap = (children: ReactNode): ReactNode => <UiProvider>{children}</UiProvider>;

describe('MarkdownBlocks segments', () => {
  it('re-renders only the last segment when a streaming tail changes, however many blocks precede it', () => {
    const blocks = Array.from({ length: 100 }, (_, ordinal) => paragraph(ordinal));
    const tail = (text: string): RenderedBlock => ({ ...paragraph(100, text), stable: false });
    const { rerender } = render(wrap(<MarkdownBlocks message={message([...blocks, tail('T')], true)} />));
    resetRenderCounts();
    for (let patch = 1; patch <= 5; patch++) {
      rerender(wrap(<MarkdownBlocks message={message([...blocks, tail(`T${String(patch)}`)], true, patch + 1)} />));
    }
    const segments = Object.entries(getRenderCounts()).filter(([id]) => id.startsWith('markdown.segment:row:'));
    const last = Math.floor(100 / SEGMENT_ORDINALS);
    expect(segments).toEqual([[`markdown.segment:row:${String(last)}`, { mounts: 0, updates: 5 }]]);
    expect(screen.getByText('T5')).toBeInTheDocument();
  });

  it('re-renders only the segment of a block replaced in the middle (a late reference, an upgrade)', () => {
    const blocks = Array.from({ length: 64 }, (_, ordinal) => paragraph(ordinal));
    const { rerender } = render(wrap(<MarkdownBlocks message={message(blocks)} />));
    resetRenderCounts();
    const replaced = [...blocks];
    replaced[20] = paragraph(20, 'Replaced.');
    rerender(wrap(<MarkdownBlocks message={message(replaced, false, 2)} />));
    expect(getRenderCounts()).toEqual({
      [`markdown.segment:row:${String(Math.floor(20 / SEGMENT_ORDINALS))}`]: { mounts: 0, updates: 1 },
    });
    expect(screen.getByText('Replaced.')).toBeInTheDocument();
  });
});

describe('MarkdownBlocks code chunks', () => {
  const lines = Array.from({ length: 70 }, (_, i) => `let value${String(i)} = compute(${String(i)});`);

  function fence(): { plain: RenderedBlock[]; highlighted: RenderedBlock[] } {
    const builder = new DocBuilder(createPipeline(STRINGS), idPrefixFor('row'));
    builder.append(`\`\`\`js\n${lines.join('\n')}\n`);
    const open = builder.update({ final: false });
    builder.append('```\n');
    const closed = builder.update({ final: true });
    return {
      plain: open.emitted.map((block) => convertBlock(block, true).block),
      highlighted: closed.emitted.map((block) => convertBlock(block, true).block),
    };
  }

  it('renders each chunk as a block box of its own and mounts an upgraded chunk as a new subtree', () => {
    const { plain, highlighted } = fence();
    expect(plain.length).toBeGreaterThanOrEqual(2);
    const { container, rerender } = render(wrap(<MarkdownBlocks message={message(plain)} />));
    const chunks = (): HTMLElement[] => [...container.querySelectorAll<HTMLElement>('pre code > span')];
    expect(chunks()).toHaveLength(plain.length);
    // The complete chunks of the open fence (the open tail is not part of this message).
    const text = plain.map((block) => block.codeTexts.join('')).join('');
    // Block boxes (laid out in a real engine by tests/browser/markdown/layout.test.tsx): same lines, same text.
    expect(chunks().every((chunk) => chunk.classList.contains(styles['code-chunk'] ?? '-'))).toBe(true);
    expect(container.querySelector('pre code')?.textContent).toBe(text);
    const before = chunks();
    const upgraded = [...plain];
    const first = highlighted[0];
    if (!first) throw new Error('no highlighted chunk');
    upgraded[0] = first;
    rerender(wrap(<MarkdownBlocks message={message(upgraded, false, 2)} />));
    const after = chunks();
    expect(after[0]).not.toBe(before[0]);
    expect(after[0]?.querySelector('[class*="syn-"]')).not.toBeNull();
    expect(after.slice(1)).toEqual(before.slice(1));
    expect(after[1]).toBe(before[1]);
    expect(container.querySelector('pre code')?.textContent).toBe(text);
  });
});

describe('MarkdownBlocks per-row bounds', () => {
  const labels = { showAll: 'Show the whole reply' as CopyText, showLess: 'Show less of the reply' as CopyText };

  function uiState(): MarkdownUiState & { readonly values: Map<string, number> } {
    const values = new Map<string, number>();
    return {
      values,
      get: (rowKey, slot) => values.get(`${rowKey}|${slot}`),
      set: (rowKey, slot, value) => {
        values.set(`${rowKey}|${slot}`, value);
      },
    };
  }

  function bounded(node: ReactNode, bounds: MarkdownRowBounds, state: MarkdownUiState | null = null): ReactNode {
    return wrap(
      <MarkdownUiStateContext value={state}>
        <MarkdownRowBoundsContext value={bounds}>{node}</MarkdownRowBoundsContext>
      </MarkdownUiStateContext>,
    );
  }

  const blocks = Array.from({ length: 12 }, (_, ordinal) => paragraph(ordinal));

  it('collapses a finished message after maxBlocks behind a disclosure button that survives remounts', () => {
    const state = uiState();
    const bounds = { maxBlocks: 5, maxNodes: 1_000, ...labels };
    const { container, unmount } = render(bounded(<MarkdownBlocks message={message(blocks)} />, bounds, state));
    expect(container.querySelectorAll('p')).toHaveLength(5);
    const toggle = screen.getByRole('button', { name: labels.showAll });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const controlled = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
    expect(controlled).not.toBeNull();
    expect(controlled).toHaveAttribute('hidden');
    fireEvent.click(toggle);
    expect(container.querySelectorAll('p')).toHaveLength(12);
    expect(screen.getByRole('button', { name: labels.showLess })).toHaveAttribute('aria-expanded', 'true');
    expect(controlled).not.toHaveAttribute('hidden');
    // Virtualized away and back: still expanded.
    unmount();
    const again = render(bounded(<MarkdownBlocks message={message(blocks)} />, bounds, state));
    expect(again.container.querySelectorAll('p')).toHaveLength(12);
    fireEvent.click(screen.getByRole('button', { name: labels.showLess }));
    expect(again.container.querySelectorAll('p')).toHaveLength(5);
  });

  it('enforces the per-row node budget (at least one item always shows)', () => {
    const heavy = Array.from({ length: 6 }, (_, ordinal) => paragraph(ordinal, `Heavy ${String(ordinal)}.`, 1_000));
    const bounds = { maxBlocks: 40, maxNodes: 2_500, ...labels };
    const { container } = render(bounded(<MarkdownBlocks message={message(heavy)} />, bounds));
    expect(container.querySelectorAll('p')).toHaveLength(2);
    cleanup();
    const huge = [paragraph(0, 'Huge.', 50_000), paragraph(1)];
    const single = render(bounded(<MarkdownBlocks message={message(huge)} />, bounds));
    expect(single.container.querySelectorAll('p')).toHaveLength(1);
  });

  it('shows a streaming reply in full and keeps it expanded once it ends (nothing read disappears)', () => {
    const state = uiState();
    const bounds = { maxBlocks: 5, maxNodes: 1_000, ...labels };
    const { container, rerender } = render(bounded(<MarkdownBlocks message={message(blocks, true)} />, bounds, state));
    expect(container.querySelectorAll('p')).toHaveLength(12);
    expect(screen.queryByRole('button')).toBeNull();
    const shown = [...container.querySelectorAll('p')];
    act(() => {
      rerender(bounded(<MarkdownBlocks message={message(blocks, false, 2)} />, bounds, state));
    });
    // The same nodes (nothing remounts when the button appears between the two parts).
    expect([...container.querySelectorAll('p')]).toEqual(shown);
    expect(container.querySelectorAll('p')[11]).toBe(shown[11]);
    expect(screen.getByRole('button', { name: labels.showLess })).toHaveAttribute('aria-expanded', 'true');
  });

  it('leaves short messages and hosts without bounds alone', () => {
    const bounds = { ...DEFAULT_ROW_BOUNDS, ...labels };
    const { container } = render(bounded(<MarkdownBlocks message={message(blocks)} />, bounds));
    expect(container.querySelectorAll('p')).toHaveLength(12);
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    const many = Array.from({ length: 80 }, (_, ordinal) => paragraph(ordinal));
    const unbounded = render(wrap(<MarkdownBlocks message={message(many)} />));
    expect(unbounded.container.querySelectorAll('p')).toHaveLength(80);
  });
});
