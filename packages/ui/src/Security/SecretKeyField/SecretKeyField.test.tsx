import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import type { UiHost } from '../../types.ts';
import { UiHostContext } from '../../UiProvider/host.ts';
import { groupSecret } from './group.ts';
import { SecretKeyField } from './SecretKeyField.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;

describe('SecretKeyField', () => {
  it('shows the key grouped and copies it whole', async () => {
    const copyText = vi.fn<UiHost['copyText']>(() => Promise.resolve(true));
    render(
      <UiHostContext value={{ openExternal: vi.fn(() => Promise.resolve(true)), copyText }}>
        <SecretKeyField label={c('Set-up key')} value="JBSWY3DPEHPK3PXP" description={c('Type it in.')} />
      </UiHostContext>,
    );
    const group = screen.getByRole('group', { name: 'Set-up key' });
    expect(group).toHaveAccessibleDescription('Type it in.');
    expect(screen.getByText('JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: t('ui.secretKeyField.copy') }));
    });
    expect(copyText).toHaveBeenCalledWith('JBSWY3DPEHPK3PXP');
  });

  it('groups by any size, or not at all', () => {
    expect(groupSecret('ABCDEFG', 3)).toBe('ABC DEF G');
    expect(groupSecret('ABCDEFG', 0)).toBe('ABCDEFG');
    expect(groupSecret('')).toBe('');
  });
});
