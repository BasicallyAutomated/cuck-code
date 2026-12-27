/**
 * DiffView with the real merge view in a real engine: both editors side by side (split) with the changes washed,
 * one editor with the removed lines above the added ones (unified), each hunk's controls placed in the changed text
 * and calling back, and no <style> element (the CSP rewrite of style-mod applies under Vitest too).
 */
import 'virtual:brand-tokens.css';
import '../../styles/index.css';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../../src/copy/index.ts';
import type { DiffViewProps, FileEditHunk } from '../../types.ts';
import { DiffView } from './DiffView.tsx';

afterEach(async () => {
  await cleanup();
});

const LABEL = t('gallery.codingEditor.diffView.label');
const ORIGINAL = ['def add(a, b):', '    return a - b', '', '', 'def sub(a, b):', '    return a - b'].join('\n');
const MODIFIED = ['def add(a, b):', '    return a + b', '', '', 'def sub(a, b):', '    return a - b'].join('\n');
const HUNKS: readonly FileEditHunk[] = [
  {
    index: 0,
    decision: 'pending',
    oldStart: 1,
    oldLines: 4,
    newStart: 1,
    newLines: 4,
    lines: [' def add(a, b):', '-    return a - b', '+    return a + b', ' ', ' '],
  },
];

function Box(props: DiffViewProps) {
  return (
    <div style={{ blockSize: '20rem' }}>
      <DiffView {...props} />
    </div>
  );
}

async function mounted(container: HTMLElement, count: number): Promise<HTMLElement[]> {
  await expect.poll(() => container.querySelectorAll('.cm-content').length, { timeout: 15_000 }).toBe(count);
  return [...container.querySelectorAll<HTMLElement>('.cm-content')];
}

describe('DiffView (CodeMirror merge)', () => {
  it('compares side by side, names both sides and puts each hunk’s controls in the changed text', async () => {
    const before = document.querySelectorAll('style').length;
    const onHunkDecision = vi.fn();
    const screen = await render(
      <Box
        label={LABEL}
        original={ORIGINAL}
        modified={MODIFIED}
        language="python"
        hunks={HUNKS}
        onHunkDecision={onHunkDecision}
        layout="split"
      />,
    );
    const [original, modified] = await mounted(screen.container, 2);
    expect(original).toHaveAttribute(
      'aria-label',
      t('ui.code.diff.sideLabel', { side: t('ui.code.diff.original'), label: LABEL }),
    );
    expect(modified).toHaveAttribute('aria-readonly', 'true');
    // The changed lines are washed on both sides.
    expect(screen.container.querySelectorAll('.cm-changedLine').length).toBeGreaterThan(0);
    // The hunk's controls sit in the changed editor, above its first changed line.
    await expect.poll(() => modified?.querySelector('.cm-hunkSlot button')).not.toBeNull();
    expect(original?.querySelector('.cm-hunkSlot')).toBeNull();
    await screen.getByRole('button', { name: t('ui.code.diff.accept') }).click();
    expect(onHunkDecision).toHaveBeenCalledWith(0, 'accepted');
    expect(document.querySelectorAll('style').length).toBe(before);
  });

  it('shows the decision once made, in place of the controls', async () => {
    const screen = await render(
      <Box
        label={LABEL}
        original={ORIGINAL}
        modified={MODIFIED}
        hunks={[{ ...HUNKS[0], decision: 'rejected' } as FileEditHunk]}
        onHunkDecision={() => undefined}
        layout="split"
      />,
    );
    await mounted(screen.container, 2);
    await expect
      .poll(() => screen.container.querySelector('.cm-hunkSlot')?.textContent ?? '')
      .toContain(t('ui.code.diff.decision.rejected'));
  });

  it('shows one document with the removed lines above the added ones (unified)', async () => {
    const screen = await render(
      <Box label={LABEL} original={ORIGINAL} modified={MODIFIED} hunks={HUNKS} layout="unified" />,
    );
    const [content] = await mounted(screen.container, 1);
    await expect.poll(() => screen.container.querySelector('.cm-deletedChunk')).not.toBeNull();
    expect(screen.container.querySelector('.cm-deletedChunk')?.textContent).toContain('return a - b');
    expect(content).toHaveAttribute('aria-label', LABEL);
    // Without onHunkDecision the hunk shows its state in words.
    await expect
      .poll(() => content?.querySelector('.cm-hunkSlot')?.textContent ?? '')
      .toContain(t('ui.code.diff.decision.pending'));
  });
});
