/**
 * CodeBlock's collapsed clip in a real engine. The brand schema allows unitless line heights, so the clip
 * must not multiply the line-height token (a unitless product is not a length: the clip would vanish while
 * the footer still says lines are hidden).
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { CodeBlock } from './CodeBlock.tsx';

const LINES = 52;
const VISIBLE = 8;
const code = Array.from({ length: LINES }, (_, i) => `const line${String(i + 1)} = ${String(i + 1)};`).join('\n');

afterEach(async () => {
  await cleanup();
  document.documentElement.style.removeProperty('--cc-line-height-sm');
});

function region(): HTMLElement {
  const element = document.querySelector<HTMLElement>('[data-ui="code-block"] [role="region"]');
  if (element === null) throw new Error('code region missing');
  return element;
}

/** Top of each rendered line of the code text (one client rect per line box fragment). */
function lineTops(code: HTMLElement): number[] {
  const range = document.createRange();
  range.selectNodeContents(code);
  return [...new Set([...range.getClientRects()].map((rect) => Math.round(rect.top * 10) / 10))].sort((a, b) => a - b);
}

function expectClippedToVisibleLines(): void {
  const scroller = region();
  const style = getComputedStyle(scroller);
  expect(style.maxBlockSize).not.toBe('none');
  const lineHeight = Number.parseFloat(style.lineHeight);
  const pre = scroller.querySelector('pre');
  const code = pre?.querySelector('code');
  if (pre == null || code == null) throw new Error('pre/code missing');
  const paddingTop = Number.parseFloat(getComputedStyle(pre).paddingTop);
  // The code text uses the block's face and metrics (not the UA's own `code { font-family: monospace }`).
  expect(getComputedStyle(code).fontFamily).toBe(getComputedStyle(pre).fontFamily);
  // Exactly the top padding plus the visible lines (1 px for sub-pixel rounding)…
  const box = scroller.getBoundingClientRect();
  expect(Math.abs(box.height - (VISIBLE * lineHeight + paddingTop))).toBeLessThanOrEqual(1);
  // …lines are one line-height apart, so the clip edge falls between line n and line n + 1 (none of the
  // next line shows)…
  const tops = lineTops(code);
  const pitch = (tops[1] ?? 0) - (tops[0] ?? 0);
  expect(Math.abs(pitch - lineHeight)).toBeLessThanOrEqual(0.5);
  expect(tops[VISIBLE] ?? 0).toBeGreaterThanOrEqual(box.bottom - 0.5);
  // …and far less than the whole block.
  expect(scroller.scrollHeight).toBeGreaterThan(LINES * lineHeight);
}

describe('CodeBlock collapsed clip', () => {
  it('clips to the visible lines with the default (length) line-height token', async () => {
    await render(
      <CodeBlock code={code} collapsedLines={VISIBLE}>
        {code}
      </CodeBlock>,
    );
    expectClippedToVisibleLines();
  });

  it('still clips when a brand uses a unitless line height (schema-valid)', async () => {
    document.documentElement.style.setProperty('--cc-line-height-sm', '1.5');
    await render(
      <CodeBlock code={code} collapsedLines={VISIBLE}>
        {code}
      </CodeBlock>,
    );
    expectClippedToVisibleLines();
  });
});
