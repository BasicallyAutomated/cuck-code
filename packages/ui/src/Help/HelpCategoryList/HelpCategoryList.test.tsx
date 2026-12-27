import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { HelpCategoryList } from './HelpCategoryList.tsx';

afterEach(cleanup);

describe('HelpCategoryList', () => {
  it('is a named list of topic buttons, described by their line and article count', async () => {
    const onOpen = vi.fn();
    render(
      <HelpCategoryList
        label={t('gallery.help.helpCategoryList.label')}
        categories={[
          { id: 'basics', title: 'Basics', description: 'Find your way around.', icon: 'info', count: 3 },
          { id: 'account', title: 'Account', count: 1 },
        ]}
        onOpen={onOpen}
      />,
    );
    expect(screen.getByRole('list', { name: t('gallery.help.helpCategoryList.label') })).toBeInTheDocument();
    const basics = screen.getByRole('button', { name: 'Basics' });
    expect(basics).toHaveAccessibleDescription(
      `Find your way around. ${t('ui.help.categories.count.other', { count: '3' })}`,
    );
    expect(screen.getByRole('button', { name: 'Account' })).toHaveAccessibleDescription(
      t('ui.help.categories.count.one', { count: '1' }),
    );
    await userEvent.click(basics);
    expect(onOpen).toHaveBeenCalledWith('basics');
  });
});
