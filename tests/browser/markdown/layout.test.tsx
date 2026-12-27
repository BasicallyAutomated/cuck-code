/**
 * Rendered markdown in a real engine:
 *  - a footnote call (a UI Button inside `sup`) must not make its line taller than the others — not with
 *    the desktop button, and not with a 44 px touch target (coarse pointers), which is simulated here by
 *    forcing the button's minimum size;
 *  - a fence rendered as chunks (each a block box of its own, so a changed chunk lays out alone) looks
 *    exactly like the same code in one piece: one line box per line, no blank line at chunk boundaries.
 */
import 'virtual:brand-tokens.css';
import '@cuckcode/ui/internal/styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { MarkdownBlocks, createInProcessMarkdownClient } from '../../../src/app/markdown/index.ts';
import { UiProvider } from '@cuckcode/ui';

const STRINGS = { footnoteLabel: 'Footnotes', footnoteBackLabel: 'Back to reference {n}' };

afterEach(async () => {
  await cleanup();
});

/** Top of every line of plain text in `paragraph` (the call's own label excluded). */
function lineTops(paragraph: Element): number[] {
  const tops = new Set<number>();
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest('button')) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) if (rect.width > 0) tops.add(Math.round(rect.top));
  }
  return [...tops].sort((a, b) => a - b);
}

function gaps(tops: readonly number[]): number[] {
  return tops.slice(1).map((top, index) => top - (tops[index] ?? top));
}

describe('footnote calls in running text', () => {
  it('keep every line of the paragraph the same height', async () => {
    const client = createInProcessMarkdownClient({ strings: STRINGS, catalogHash: 'layout' });
    const sentence = 'Rendered markdown keeps its rhythm while a footnote call sits in the middle of a line';
    const content = `${sentence}. ${sentence}[^1] and continues. ${sentence}. ${sentence}.\n\n[^1]: The note.\n`;
    await client.renderMessages([{ key: 'f', content, conversationId: 'c' }]);
    const message = client.store.get('f');
    if (!message) throw new Error('not rendered');
    const screen = await render(
      <UiProvider>
        <div style={{ inlineSize: '420px' }}>
          <MarkdownBlocks message={message} />
        </div>
      </UiProvider>,
    );
    const call = screen.container.querySelector('p button');
    const paragraph = call?.closest('p');
    if (!call || !paragraph) throw new Error('footnote call missing');
    const lineHeight = Number.parseFloat(getComputedStyle(paragraph).lineHeight);

    const desktop = gaps(lineTops(paragraph));
    expect(desktop.length).toBeGreaterThanOrEqual(3);
    for (const gap of desktop) expect(Math.abs(gap - lineHeight)).toBeLessThanOrEqual(1);

    // A coarse-pointer touch target: far taller than a line, and the lines still do not move.
    (call as HTMLElement).style.minBlockSize = '44px';
    (call as HTMLElement).style.minInlineSize = '44px';
    const touch = gaps(lineTops(paragraph));
    for (const gap of touch) expect(Math.abs(gap - lineHeight)).toBeLessThanOrEqual(1);
    expect((call as HTMLElement).getBoundingClientRect().height).toBeGreaterThanOrEqual(43);
    client.dispose();
  });
});

describe('fence chunks', () => {
  it('lay out as the same lines as the code in one piece', async () => {
    const client = createInProcessMarkdownClient({ strings: STRINGS, catalogHash: 'layout' });
    const lines = Array.from(
      { length: 75 },
      (_, i) => `const value${String(i)} = compute(${String(i)}); // ${String(i)}`,
    );
    await client.renderMessages([
      { key: 'c', content: `\`\`\`ts\n${lines.join('\n')}\n\`\`\`\n`, conversationId: 'c' },
    ]);
    const message = client.store.get('c');
    if (!message) throw new Error('not rendered');
    expect(message.blocks.length).toBeGreaterThanOrEqual(3);
    const screen = await render(
      <UiProvider>
        <div style={{ inlineSize: '640px' }}>
          <MarkdownBlocks message={message} />
        </div>
      </UiProvider>,
    );
    const code = screen.container.querySelector('pre code');
    if (!code) throw new Error('code missing');
    const chunks = [...code.children] as HTMLElement[];
    expect(chunks.length).toBe(message.blocks.length);
    for (const chunk of chunks) expect(getComputedStyle(chunk).display).toBe('block');
    // Expanded (no "Show more" clip), every line is one line box, one line height apart, across chunks.
    const scroller = code.closest('pre')?.parentElement;
    if (scroller) scroller.style.maxBlockSize = 'none';
    const lineHeight = Number.parseFloat(getComputedStyle(code.closest('pre') ?? code).lineHeight);
    const tops = lineTops(code);
    expect(tops).toHaveLength(lines.length);
    for (const gap of gaps(tops)) expect(Math.abs(gap - lineHeight)).toBeLessThanOrEqual(1);
    expect(code.getBoundingClientRect().height).toBeLessThanOrEqual(lines.length * lineHeight + 1);
    client.dispose();
  });
});
