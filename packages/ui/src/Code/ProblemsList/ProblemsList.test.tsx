import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VirtuosoMockContext } from 'react-virtuoso';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { CodeDiagnostic } from '../../types.ts';
import { ProblemsList } from './ProblemsList.tsx';

afterEach(cleanup);

const label = t('gallery.codingFiles.problemsList.label');
const at = (line: number, character: number) => ({
  start: { line, character },
  end: { line, character: character + 1 },
});

const DIAGNOSTICS: readonly CodeDiagnostic[] = [
  { path: 'src/b.ts', range: at(4, 2), severity: 'warning', message: 'unused b', source: 'eslint', code: 'no-unused' },
  { path: 'src/a.ts', range: at(9, 0), severity: 'info', message: 'info a', source: null, code: null },
  { path: 'src/c.ts', range: at(1, 4), severity: 'error', message: 'type error c', source: 'typescript', code: '2322' },
  { path: 'src/a.ts', range: at(2, 6), severity: 'warning', message: 'warn a', source: 'eslint', code: null },
];

function Harness({ onOpen = vi.fn() }: { readonly onOpen?: (diagnostic: CodeDiagnostic) => void }) {
  return (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 600, itemHeight: 30 }}>
      <ProblemsList label={label} diagnostics={DIAGNOSTICS} onOpen={onOpen} />
    </VirtuosoMockContext.Provider>
  );
}

describe('ProblemsList', () => {
  it('lists files with errors first, then warnings, each problem under its file, most severe first', () => {
    render(<Harness />);
    const rows = screen.getAllByRole('treeitem').map((row) => row.textContent);
    expect(rows[0]).toContain('c.ts');
    expect(rows[1]).toContain('type error c');
    expect(rows[2]).toContain('a.ts');
    expect(rows[3]).toContain('warn a');
    expect(rows[4]).toContain('info a');
    expect(rows[5]).toContain('b.ts');
    expect(rows[6]).toContain('unused b');
  });

  it('reads each problem as its severity, message, source and location in words', () => {
    render(<Harness />);
    const row = screen.getAllByRole('treeitem')[1];
    expect(row).toHaveTextContent(t('ui.code.tree.severity.error'));
    expect(row).toHaveTextContent('typescript(2322)');
    expect(row).toHaveTextContent(t('ui.code.tree.problems.location', { line: '2', column: '5' }));
    expect(row).toHaveTextContent(t('ui.code.tree.problems.locationShort', { line: '2', column: '5' }));
  });

  it('counts each file’s problems', () => {
    render(<Harness />);
    expect(screen.getAllByRole('treeitem')[2]).toHaveTextContent(
      t('ui.code.tree.problems.count.other', { count: '2' }),
    );
  });

  it('opens a problem with Enter', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<Harness onOpen={onOpen} />);
    const row = screen.getAllByRole('treeitem')[3];
    if (row === undefined) throw new Error('no row');
    act(() => {
      row.focus();
    });
    await user.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledWith(DIAGNOSTICS[3]);
  });
});
