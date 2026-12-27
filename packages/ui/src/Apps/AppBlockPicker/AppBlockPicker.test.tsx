import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APP_BLOCK_TYPES } from '../../../../../src/api/contract/index.ts';
import { t } from '../../../../../src/copy/index.ts';
import { AppBlockPicker } from './AppBlockPicker.tsx';

afterEach(cleanup);

describe('AppBlockPicker', () => {
  it('lists every type of the registry and picks one', async () => {
    const onPick = vi.fn();
    render(<AppBlockPicker onPick={onPick} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.apps.builder.add') }));
    expect(await screen.findAllByRole('menuitem')).toHaveLength(APP_BLOCK_TYPES.length);
    await userEvent.click(screen.getByRole('menuitem', { name: t('ui.apps.blocks.chart') }));
    expect(onPick).toHaveBeenCalledWith('chart');
  });
});
