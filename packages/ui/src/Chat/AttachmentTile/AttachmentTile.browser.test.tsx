/**
 * AttachmentTile's image grid in a real engine: four images make a 2 × 2 grid of equal cells, three put the first
 * in a tall cell beside the other two, and the grid never grows wider than its container.
 */
import 'virtual:brand-tokens.css';
import '../../styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import type { AttachmentItem } from '../../types.ts';
import { AttachmentTile } from './AttachmentTile.tsx';

afterEach(async () => {
  await cleanup();
});

const image = (n: number): AttachmentItem => ({
  id: `i${String(n)}`,
  file: { name: `photo-${String(n)}.png`, mimeType: 'image/png', sizeBytes: 1000 },
});

function cells(): DOMRect[] {
  return [...document.querySelectorAll('[data-ui="attachment-tile"] li')].map((cell) => cell.getBoundingClientRect());
}

describe('AttachmentTile grid', () => {
  it('lays four images out as two equal rows of two', async () => {
    await render(<AttachmentTile attachments={[1, 2, 3, 4].map(image)} />);
    const [a, b, c, d] = cells();
    if (a === undefined || b === undefined || c === undefined || d === undefined) throw new Error('cells missing');
    expect(Math.abs(a.top - b.top)).toBeLessThan(1);
    expect(Math.abs(c.top - d.top)).toBeLessThan(1);
    expect(c.top).toBeGreaterThan(a.bottom - 1);
    expect(Math.abs(a.width - b.width)).toBeLessThan(1);
    expect(Math.abs(a.height - c.height)).toBeLessThan(1);
  });

  it('gives the first of three images the tall cell', async () => {
    await render(<AttachmentTile attachments={[1, 2, 3].map(image)} />);
    const [a, b, c] = cells();
    if (a === undefined || b === undefined || c === undefined) throw new Error('cells missing');
    expect(a.height).toBeGreaterThan(b.height + c.height - 1);
    expect(Math.abs(b.left - c.left)).toBeLessThan(1);
  });

  it('never grows wider than a narrow container', async () => {
    await render(
      <div style={{ inlineSize: '12rem' }}>
        <AttachmentTile attachments={[1, 2, 3, 4, 5].map(image)} />
      </div>,
    );
    const tile = document.querySelector('[data-ui="attachment-tile"]');
    if (tile === null) throw new Error('tile missing');
    expect(tile.scrollWidth).toBeLessThanOrEqual(tile.clientWidth + 1);
    for (const cell of cells()) expect(cell.right).toBeLessThanOrEqual(tile.getBoundingClientRect().right + 1);
  });
});
