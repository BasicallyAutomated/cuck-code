import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import * as store from '../../Announcer/store.ts';
import { ConsentBanner } from './ConsentBanner.tsx';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderBanner(overrides: Partial<Parameters<typeof ConsentBanner>[0]> = {}) {
  const handlers = { onAcceptAll: vi.fn(), onRejectAll: vi.fn(), onCustomise: vi.fn() };
  render(
    <ConsentBanner
      title={t('gallery.privacy.consentBanner.title')}
      description={t('gallery.privacy.consentBanner.description')}
      {...handlers}
      {...overrides}
    />,
  );
  return handlers;
}

describe('ConsentBanner', () => {
  it('a region named by its title, announced politely once; not a dialog', () => {
    const announce = vi.spyOn(store, 'announce');
    renderBanner();
    expect(screen.getByRole('region', { name: t('gallery.privacy.consentBanner.title') })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(announce).toHaveBeenCalledWith(t('gallery.privacy.consentBanner.title'), 'polite');
  });

  it('Reject all and Accept all are the same kind of button, side by side, Reject first', () => {
    renderBanner();
    const group = screen.getByRole('group', { name: t('ui.consentBanner.actions') });
    const buttons = Array.from(group.querySelectorAll('button')).map((button) => button.textContent);
    expect(buttons.slice(0, 2)).toEqual([t('ui.consentBanner.rejectAll'), t('ui.consentBanner.acceptAll')]);
    const reject = screen.getByRole('button', { name: t('ui.consentBanner.rejectAll') });
    const accept = screen.getByRole('button', { name: t('ui.consentBanner.acceptAll') });
    expect(reject.className).toBe(accept.className);
  });

  it('each choice calls its handler (keyboard too)', async () => {
    const user = userEvent.setup();
    const handlers = renderBanner();
    await user.click(screen.getByRole('button', { name: t('ui.consentBanner.rejectAll') }));
    expect(handlers.onRejectAll).toHaveBeenCalledOnce();
    screen.getByRole('button', { name: t('ui.consentBanner.acceptAll') }).focus();
    await user.keyboard('{Enter}');
    expect(handlers.onAcceptAll).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: t('ui.consentBanner.customise') }));
    expect(handlers.onCustomise).toHaveBeenCalledOnce();
  });

  it('shows the policy-update notice when given', () => {
    renderBanner({ notice: t('gallery.privacy.consentBanner.notice') });
    expect(screen.getByText(t('gallery.privacy.consentBanner.notice'))).toBeInTheDocument();
  });
});
