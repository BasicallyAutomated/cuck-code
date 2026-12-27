/**
 * Text `preserveLines` in a real engine (jsdom has no cascade): preformatted plain text keeps its line breaks and
 * still wraps a line too long for its container (no sideways overflow); `truncate` wins over it.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { Text } from './Text.tsx';

afterEach(async () => {
  await cleanup();
});

const LONG_LINE = 'word '.repeat(80).trim();

describe('Text preserveLines', () => {
  it('keeps line breaks and wraps long lines', async () => {
    const screen = await render(
      <div style={{ inlineSize: '20rem' }}>
        <Text as="p" mono preserveLines>
          {`first line\n  indented\n\n${LONG_LINE}`}
        </Text>
      </div>,
    );
    const paragraph = screen.container.querySelector('p');
    if (!paragraph) throw new Error('no paragraph');
    expect(getComputedStyle(paragraph).whiteSpace).toBe('pre-wrap');
    // The text's own break and blank line make at least four lines; the long line wraps instead of overflowing.
    // (`content-visibility: auto` lays an on-screen block out at the next rendering opportunity: until then it has
    // its intrinsic size of three lines, so the height is polled.)
    expect(paragraph.scrollWidth).toBeLessThanOrEqual(paragraph.clientWidth);
    const lineHeight = Number.parseFloat(getComputedStyle(paragraph).lineHeight);
    await expect.poll(() => paragraph.getBoundingClientRect().height).toBeGreaterThan(lineHeight * 5);
  });

  it('collapses white space by default, and truncation wins over preserveLines', async () => {
    const screen = await render(
      <>
        <Text as="p">{'one\ntwo'}</Text>
        <Text as="p" truncate preserveLines>
          {'one\ntwo'}
        </Text>
      </>,
    );
    const [plain, truncated] = [...screen.container.querySelectorAll('p')];
    if (!plain || !truncated) throw new Error('missing paragraphs');
    expect(getComputedStyle(plain).whiteSpace).toBe('normal');
    expect(getComputedStyle(truncated).whiteSpace).toBe('nowrap');
  });
});
