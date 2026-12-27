import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import userEvent from '@testing-library/user-event';
import { FilterBar } from './FilterBar.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

describe('FilterBar', () => {
  it('builds a named group of controls from the specs, with Clear', async () => {
    const onSearch = vi.fn();
    const onClear = vi.fn();
    render(
      <FilterBar
        label={c('Filter the log')}
        filters={[
          { kind: 'search', id: 'q', label: c('Search'), value: '', onChange: onSearch },
          {
            kind: 'select',
            id: 'a',
            label: c('Action'),
            value: 'any',
            options: [{ value: 'any', label: c('Any') }],
            onChange: vi.fn(),
          },
        ]}
        onClear={onClear}
      />,
    );
    const group = screen.getByRole('group', { name: 'Filter the log' });
    await userEvent.type(within(group).getByRole('searchbox', { name: 'Search' }), 'x');
    expect(onSearch).toHaveBeenCalledWith('x');
    expect(within(group).getByRole('combobox', { name: 'Action' })).toBeInTheDocument();
    await userEvent.click(within(group).getByRole('button', { name: t('ui.work.filters.clear') }));
    expect(onClear).toHaveBeenCalledOnce();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a segmented choice, end actions and a polite count of what is shown', async () => {
    const onShow = vi.fn();
    render(
      <FilterBar
        label={c('Filter integrations')}
        filters={[
          {
            kind: 'segmented',
            id: 'show',
            label: c('Show'),
            value: 'all',
            options: [
              { value: 'all', label: c('All') },
              { value: 'installed', label: c('Installed') },
            ],
            onChange: onShow,
          },
        ]}
        actions={<span>{c('Submit yours')}</span>}
        summary={c('6 integrations')}
      />,
    );
    const group = screen.getByRole('group', { name: 'Filter integrations' });
    await userEvent.click(within(group).getByRole('button', { name: 'Installed' }));
    expect(onShow).toHaveBeenCalledWith('installed');
    expect(within(group).getByText('Submit yours')).toBeVisible();
    expect(within(group).getByRole('status')).toHaveTextContent('6 integrations');
  });
});
