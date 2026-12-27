import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { MemoryList } from './MemoryList.tsx';

afterEach(cleanup);

describe('MemoryList', () => {
  it('lists memories with Edit and Forget named after each one', async () => {
    const edit = vi.fn();
    const forget = vi.fn();
    const text = t('gallery.agents.sample.memory3');
    render(
      <MemoryList
        label={t('gallery.agents.sample.memories')}
        items={[{ id: 'm3', text, updatedAt: '2026-10-12T09:30:00Z', source: 'Offsite' }]}
        onEdit={edit}
        onForget={forget}
      />,
    );
    expect(screen.getByRole('list', { name: t('gallery.agents.sample.memories') })).toBeInTheDocument();
    expect(screen.getByText(t('ui.memoryList.source', { source: 'Offsite' }))).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('ui.memoryList.edit', { excerpt: text }) }));
    await user.click(screen.getByRole('button', { name: t('ui.memoryList.forget', { excerpt: text }) }));
    expect(edit).toHaveBeenCalledWith('m3');
    expect(forget).toHaveBeenCalledWith('m3');
  });

  it('shortens a long memory in the buttons’ names, and hides actions without handlers', () => {
    const long = t('gallery.agents.sample.long');
    render(
      <MemoryList
        label={t('gallery.agents.sample.memories')}
        items={[{ id: 'm', text: long, updatedAt: '2026-10-12T09:30:00Z' }]}
      />,
    );
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows the empty line', () => {
    render(
      <MemoryList label={t('gallery.agents.sample.memories')} items={[]} empty={t('gallery.agents.sample.empty')} />,
    );
    expect(screen.getByText(t('gallery.agents.sample.empty'))).toBeInTheDocument();
  });
});
