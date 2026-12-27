import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ChangedFile } from '../../types.ts';
import { ChangesList } from './ChangesList.tsx';

afterEach(cleanup);

const label = t('gallery.codingWorkspace.changesList.label');
const FILES: readonly ChangedFile[] = [
  { path: 'src/math.ts', state: 'modified', added: 1, removed: 1 },
  { path: 'src/time.ts', oldPath: 'src/format.ts', state: 'renamed' },
];

describe('ChangesList', () => {
  it('lists each file with its git state and counts; a row press selects it', () => {
    const onSelect = vi.fn();
    render(<ChangesList label={label} files={FILES} selectedPath="src/math.ts" onSelect={onSelect} />);
    const list = screen.getByRole('list', { name: label });
    expect(list.querySelectorAll('li')).toHaveLength(2);
    const [math, time] = screen.getAllByRole('button');
    expect(math).toHaveAttribute('aria-current', 'true');
    expect(math).toHaveTextContent(t('ui.code.tree.git.modified'));
    expect(math).toHaveTextContent(t('ui.code.diff.added.one', { count: '1' }));
    expect(time).not.toHaveAttribute('aria-current');
    expect(time).toHaveTextContent(t('ui.codeWorkspace.changes.renamed', { path: 'src/format.ts' }));
    fireEvent.click(time as HTMLElement);
    expect(onSelect).toHaveBeenCalledWith(FILES[1]);
  });

  it('without onSelect the rows are text', () => {
    render(<ChangesList label={label} files={FILES} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('says so when nothing changed', () => {
    render(<ChangesList label={label} files={[]} />);
    expect(screen.getByText(t('ui.codeWorkspace.changes.empty'))).toBeInTheDocument();
  });
});
