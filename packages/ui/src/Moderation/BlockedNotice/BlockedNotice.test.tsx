import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { BlockedNotice } from './BlockedNotice.tsx';

afterEach(cleanup);

describe('BlockedNotice', () => {
  it('collapses the message to one line; the message mounts only once shown', async () => {
    const user = userEvent.setup();
    render(
      <BlockedNotice>
        <p>{t('gallery.moderation.samples.abuse')}</p>
      </BlockedNotice>,
    );
    expect(screen.getByText(t('ui.blocked.label'))).toBeInTheDocument();
    expect(screen.queryByText(t('gallery.moderation.samples.abuse'))).toBeNull();
    const toggle = screen.getByRole('button', { name: t('ui.blocked.show') });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    expect(screen.getByText(t('gallery.moderation.samples.abuse'))).toBeVisible();
    expect(screen.getByRole('button', { name: t('ui.blocked.hide') })).toHaveAttribute('aria-expanded', 'true');
  });
});
