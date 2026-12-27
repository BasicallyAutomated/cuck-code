import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CopyText } from '../../../../../src/copy/index.ts';
import { SecurityMethodRow } from './SecurityMethodRow.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;

describe('SecurityMethodRow', () => {
  it('says the state in words and offers its actions as a named group', async () => {
    const setUp = vi.fn();
    render(
      <SecurityMethodRow
        icon="security"
        title={c('Two-factor sign-in')}
        description={c('A code after your password.')}
        status={{ tone: 'neutral', label: c('Off') }}
        actionsLabel={c('Two-factor actions')}
        actions={[{ id: 'set-up', label: c('Set up'), variant: 'primary', onSelect: setUp }]}
      />,
    );
    expect(screen.getByText('Two-factor sign-in')).toBeInTheDocument();
    expect(screen.getByText('Off')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Two-factor actions' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Set up' }));
    expect(setUp).toHaveBeenCalledOnce();
  });
});
