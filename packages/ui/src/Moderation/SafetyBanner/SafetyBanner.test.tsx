import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { SafetyBanner } from './SafetyBanner.tsx';

afterEach(cleanup);

describe('SafetyBanner', () => {
  it('says why, names the categories and offers its actions', async () => {
    const report = vi.fn();
    render(
      <SafetyBanner
        title={t('gallery.moderation.safetyBanner.title')}
        description={t('gallery.moderation.safetyBanner.description')}
        categories={[t('gallery.moderation.samples.misinformation')]}
        actions={[{ id: 'report', label: t('gallery.moderation.samples.report'), onSelect: report }]}
      />,
    );
    expect(screen.getByText(t('gallery.moderation.safetyBanner.title'))).toBeInTheDocument();
    expect(screen.getByRole('list', { name: t('ui.safety.flaggedFor') })).toHaveTextContent(
      t('gallery.moderation.samples.misinformation'),
    );
    await userEvent.click(screen.getByRole('button', { name: t('gallery.moderation.samples.report') }));
    expect(report).toHaveBeenCalledOnce();
  });

  it('a sure verdict draws the danger tone; no categories, no list', () => {
    const { container } = render(<SafetyBanner title={t('gallery.moderation.safetyBanner.high')} level="high" />);
    expect(container.querySelector('[data-ui="callout"]')?.className).toMatch(/danger/);
    expect(screen.queryByRole('list')).toBeNull();
  });
});
