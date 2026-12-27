import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SearchOperatorTable } from '../../../../src/api/contract/index.ts';
import { t, type CopyText } from '../../../../src/copy/index.ts';
import { SearchQueryField } from './SearchQueryField.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;
const OPERATORS = {
  type: { kind: 'enum', values: ['pdf', 'image'] },
  owner: { kind: 'text' },
  after: { kind: 'date' },
} as const satisfies SearchOperatorTable;
const HINTS = [
  { name: 'type', label: c('Type') },
  { name: 'owner', label: c('Owner') },
  { name: 'after', label: c('After') },
];

const seen = vi.fn<(value: string) => void>();
const latest = (): string => seen.mock.lastCall?.[0] ?? '';
function Field({ initial = '', onSubmit = vi.fn() }: { initial?: string; onSubmit?: (q: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <SearchQueryField
      label={c('Search files')}
      value={value}
      onChange={(next) => {
        setValue(next);
        seen(next);
      }}
      onSubmit={onSubmit}
      operators={OPERATORS}
      hints={HINTS}
    />
  );
}

describe('SearchQueryField', () => {
  it('shows operators as chips (an invalid one marked) and removes exactly a chip’s text', async () => {
    const onSubmit = vi.fn();
    render(<Field initial="type:pdf budget after:2026-13-01" onSubmit={onSubmit} />);
    expect(screen.getByRole('search', { name: 'Search files' })).toBeInTheDocument();
    expect(screen.getByText(`, ${t('ui.searchQuery.issues.invalid_date')}`)).toBeInTheDocument();
    const chip = t('ui.searchQuery.chip', { name: 'Type', value: 'pdf' });
    await userEvent.click(screen.getByRole('button', { name: t('ui.searchQuery.remove', { filter: chip }) }));
    expect(latest()).toBe('budget after:2026-13-01');
    expect(onSubmit).toHaveBeenCalledWith('budget after:2026-13-01');
  });

  it('suggests operator names, then enum values; Enter searches', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<Field onSubmit={onSubmit} />);
    const field = screen.getByRole('searchbox', { name: 'Search files' });
    await user.type(field, 'ty');
    expect(await screen.findByRole('option', { name: /type:/ })).toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(latest()).toBe('type:');
    expect(await screen.findByRole('option', { name: 'type:pdf' })).toBeInTheDocument();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(latest()).toBe('type:image ');
    await user.keyboard('{Enter}');
    expect(onSubmit).toHaveBeenCalledWith('type:image ');
  });
});
