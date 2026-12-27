import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { PermissionModeSelect } from './PermissionModeSelect.tsx';

afterEach(cleanup);

const label = t('gallery.codingWorkspace.permissionModeSelect.label');
const optionNames = () => screen.getAllByRole('option').map((option) => option.textContent);

describe('PermissionModeSelect', () => {
  it('offers ask, accept edits and plan by default, in the badge’s words', () => {
    render(<PermissionModeSelect label={label} value="ask" onChange={vi.fn()} />);
    expect(optionNames()).toEqual([
      t('ui.code.chrome.mode.ask'),
      t('ui.code.chrome.mode.acceptEdits'),
      t('ui.code.chrome.mode.plan'),
    ]);
  });

  it('keeps a current mode outside the list on offer', () => {
    render(<PermissionModeSelect label={label} value="bypass" onChange={vi.fn()} />);
    expect(optionNames()).toContain(t('ui.code.chrome.mode.bypass'));
    expect(screen.getByRole('combobox', { name: label })).toHaveValue('bypass');
  });

  it('reports the picked mode', () => {
    const onChange = vi.fn();
    render(<PermissionModeSelect label={label} value="ask" onChange={onChange} />);
    fireEvent.change(screen.getByRole('combobox', { name: label }), { target: { value: 'acceptEdits' } });
    expect(onChange).toHaveBeenCalledWith('acceptEdits');
  });
});
