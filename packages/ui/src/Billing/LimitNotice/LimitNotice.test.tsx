import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import * as store from '../../Announcer/store.ts';
import { LimitNotice } from './LimitNotice.tsx';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LimitNotice', () => {
  it('a reached limit: the message, the action, and one assertive announcement', async () => {
    const user = userEvent.setup();
    const announce = vi.spyOn(store, 'announce');
    const upgrade = vi.fn();
    render(
      <LimitNotice
        level="reached"
        title={t('gallery.billing.limitNotice.reachedTitle')}
        description={t('gallery.billing.limitNotice.reachedDescription')}
        action={{ id: 'upgrade', label: t('gallery.billing.limitNotice.upgrade'), onSelect: upgrade }}
      />,
    );
    expect(screen.getByText(t('gallery.billing.limitNotice.reachedDescription'))).toBeInTheDocument();
    expect(announce).toHaveBeenCalledWith(t('gallery.billing.limitNotice.reachedTitle'), 'assertive');
    await user.click(screen.getByRole('button', { name: t('gallery.billing.limitNotice.upgrade') }));
    expect(upgrade).toHaveBeenCalledOnce();
  });

  it('a warning: polite, with the usage bar', () => {
    const announce = vi.spyOn(store, 'announce');
    render(
      <LimitNotice
        level="warning"
        title={t('gallery.billing.limitNotice.warningTitle')}
        usage={{ label: t('gallery.billing.limitNotice.usage'), used: 85, limit: 100 }}
      />,
    );
    expect(announce).toHaveBeenCalledWith(t('gallery.billing.limitNotice.warningTitle'), 'polite');
    expect(screen.getByRole('meter', { name: t('gallery.billing.limitNotice.usage') })).toHaveAttribute(
      'data-level',
      'warning',
    );
  });
});
