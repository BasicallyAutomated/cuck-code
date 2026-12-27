import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { countDiffLines } from '../DiffHunks/diff-lines.ts';
import { DiffStat } from './DiffStat.tsx';

afterEach(cleanup);

describe('DiffStat', () => {
  it('shows the signed counts and reads them as words', () => {
    const { container } = render(<DiffStat added={12} removed={1} />);
    expect(container).toHaveTextContent('+12');
    expect(container).toHaveTextContent('−1');
    expect(
      screen.getByText(
        `${t('ui.code.diff.added.other', { count: '12' })}, ${t('ui.code.diff.removed.one', { count: '1' })}`,
      ),
    ).toBeInTheDocument();
  });

  it('counts a change’s hunks (countDiffLines feeds it)', () => {
    expect(countDiffLines([{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ['-a', '+b', '+c'] }])).toEqual(
      { added: 2, removed: 1 },
    );
  });
});
