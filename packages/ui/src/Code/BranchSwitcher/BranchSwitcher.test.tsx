import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { BranchSwitcher } from './BranchSwitcher.tsx';

afterEach(cleanup);

const select = () => screen.getByRole('combobox', { name: t('ui.codeWorkspace.branch.label') });

describe('BranchSwitcher', () => {
  it('shows the current branch, switches to a picked one and offers New branch', () => {
    const onSwitch = vi.fn();
    const onCreate = vi.fn();
    render(<BranchSwitcher branches={['main', 'fix-add']} current="main" onSwitch={onSwitch} onCreate={onCreate} />);
    expect(select()).toHaveValue('main');
    fireEvent.change(select(), { target: { value: 'fix-add' } });
    expect(onSwitch).toHaveBeenCalledWith('fix-add');
    fireEvent.click(screen.getByRole('button', { name: t('ui.codeWorkspace.branch.create') }));
    expect(onCreate).toHaveBeenCalled();
  });

  it('a detached HEAD shows "No branch", which never switches anywhere', () => {
    const onSwitch = vi.fn();
    render(<BranchSwitcher branches={['main']} current={null} onSwitch={onSwitch} />);
    expect(screen.getByRole('option', { name: t('ui.codeWorkspace.branch.none') })).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    fireEvent.change(select(), { target: { value: '' } });
    expect(onSwitch).not.toHaveBeenCalled();
  });
});
