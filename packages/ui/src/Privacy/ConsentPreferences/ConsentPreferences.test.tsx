import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { ConsentCategory } from '../../types.ts';
import { ConsentPreferences } from './ConsentPreferences.tsx';

afterEach(cleanup);

const CATEGORIES: readonly ConsentCategory[] = [
  {
    id: 'necessary',
    title: t('gallery.privacy.category.necessary.title'),
    description: t('gallery.privacy.category.necessary.description'),
    required: true,
  },
  {
    id: 'analytics',
    title: t('gallery.privacy.category.analytics.title'),
    description: t('gallery.privacy.category.analytics.description'),
  },
  {
    id: 'marketing',
    title: t('gallery.privacy.category.marketing.title'),
    description: t('gallery.privacy.category.marketing.description'),
  },
];

function renderPreferences(choices: Readonly<Record<string, boolean>> = {}) {
  const handlers = { onChoicesChange: vi.fn(), onSave: vi.fn(), onAcceptAll: vi.fn(), onRejectAll: vi.fn() };
  render(
    <ConsentPreferences
      label={t('gallery.privacy.consentPreferences.label')}
      categories={CATEGORIES}
      choices={choices}
      status={t('gallery.privacy.consentPreferences.status')}
      {...handlers}
    />,
  );
  return handlers;
}

describe('ConsentPreferences', () => {
  it('nothing optional is pre-ticked: every switch is off without an answer', () => {
    renderPreferences();
    const group = screen.getByRole('group', { name: t('gallery.privacy.consentPreferences.label') });
    const switches = Array.from(group.querySelectorAll('[role="switch"]'));
    expect(switches).toHaveLength(2);
    for (const toggle of switches) expect(toggle).not.toBeChecked();
    expect(screen.getByText(t('gallery.privacy.consentPreferences.status'))).toBeInTheDocument();
  });

  it('a switch reports the new choices; the actions call their handlers', async () => {
    const user = userEvent.setup();
    const handlers = renderPreferences({ analytics: false, marketing: true });
    await user.click(screen.getByRole('switch', { name: CATEGORIES[1]?.title ?? '' }));
    expect(handlers.onChoicesChange).toHaveBeenCalledWith({ analytics: true, marketing: true });
    await user.click(screen.getByRole('button', { name: t('ui.consentPreferences.rejectAll') }));
    await user.click(screen.getByRole('button', { name: t('ui.consentPreferences.acceptAll') }));
    await user.click(screen.getByRole('button', { name: t('ui.consentPreferences.save') }));
    expect(handlers.onRejectAll).toHaveBeenCalledOnce();
    expect(handlers.onAcceptAll).toHaveBeenCalledOnce();
    expect(handlers.onSave).toHaveBeenCalledOnce();
  });

  it('Reject all and Accept all look the same', () => {
    renderPreferences();
    expect(screen.getByRole('button', { name: t('ui.consentPreferences.rejectAll') }).className).toBe(
      screen.getByRole('button', { name: t('ui.consentPreferences.acceptAll') }).className,
    );
  });
});
