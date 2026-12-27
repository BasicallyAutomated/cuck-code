import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { DeletionBlockerList } from './DeletionBlockerList.tsx';

afterEach(cleanup);

describe('DeletionBlockerList', () => {
  it('each blocker with its action, under the title', async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    render(
      <DeletionBlockerList
        title={t('gallery.privacy.deletionBlockerList.title')}
        items={[
          {
            id: 'acme',
            label: t('gallery.privacy.deletionBlockerList.org'),
            action: { id: 'open', label: t('gallery.privacy.deletionBlockerList.open'), onSelect: open },
          },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: t('gallery.privacy.deletionBlockerList.title') });
    expect(list).toHaveTextContent(t('gallery.privacy.deletionBlockerList.org'));
    await user.click(screen.getByRole('button', { name: t('gallery.privacy.deletionBlockerList.open') }));
    expect(open).toHaveBeenCalledOnce();
  });

  it('nothing when nothing blocks', () => {
    const { container } = render(
      <DeletionBlockerList title={t('gallery.privacy.deletionBlockerList.title')} items={[]} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
