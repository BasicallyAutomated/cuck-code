/**
 * Settings › About › Open-source licences: the button opens the notices dialog over settings, which loads the
 * build's third-party notices only once opened and shows them (populated), the error state with a working retry
 * when the chunk fails to load, and the empty state for a blank file; closing returns focus to the button.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../src/copy/index.ts';
import { AboutSection } from '../../../src/features/settings/AboutSection.tsx';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

/** What the notices chunk yields: its text, or a failed load (an aborted or missing chunk). */
const notices = vi.hoisted(() => ({
  loads: 0,
  fail: false,
  text: 'THIRD-PARTY SOFTWARE NOTICES\n\nexample-package 1.0.0 — MIT\nCopyright (c) Example Authors',
}));

vi.mock('../../../licenses/THIRD-PARTY-NOTICES.txt?raw', () => ({
  get default(): string {
    notices.loads += 1;
    if (notices.fail) throw new TypeError('Failed to fetch dynamically imported module');
    return notices.text;
  },
}));

afterEach(() => {
  cleanup();
  notices.loads = 0;
  notices.fail = false;
  notices.text = 'THIRD-PARTY SOFTWARE NOTICES\n\nexample-package 1.0.0 — MIT\nCopyright (c) Example Authors';
});

function renderAbout() {
  render(
    <TestProviders services={createTestServices()}>
      <AboutSection />
    </TestProviders>,
  );
  return screen.getByRole('button', { name: t('settings.about.licences.open') });
}

const noticesRegion = () => screen.findByRole('region', { name: t('settings.about.licences.text') });

describe('Open-source licences', () => {
  it('loads nothing until opened, then shows the notices by paragraph with their line breaks; closing returns focus', async () => {
    const user = userEvent.setup();
    const open = renderAbout();
    expect(notices.loads).toBe(0);

    await user.click(open);
    const dialog = await screen.findByRole('dialog', { name: t('settings.about.licences.title') });
    expect(dialog).toHaveAccessibleDescription(t('settings.about.licences.description'));
    const region = await noticesRegion();
    expect(region).toHaveAttribute('tabindex', '0');
    // One block per paragraph (blank-line separated), each keeping its own line breaks.
    expect([...region.querySelectorAll('div')].map((block) => block.textContent).filter((text) => text !== '')).toEqual(
      expect.arrayContaining([
        'THIRD-PARTY SOFTWARE NOTICES',
        'example-package 1.0.0 — MIT\nCopyright (c) Example Authors',
      ]),
    );

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: t('settings.about.licences.title') })).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(open).toHaveFocus();
    });
  });

  it('shows the error state when the notices fail to load, and Retry loads them', async () => {
    const user = userEvent.setup();
    notices.fail = true;
    await user.click(renderAbout());
    expect(await screen.findByText(t('settings.about.licences.errorTitle'))).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: t('settings.about.licences.text') })).not.toBeInTheDocument();

    notices.fail = false;
    await user.click(screen.getByRole('button', { name: t('errors.retry') }));
    expect((await noticesRegion()).textContent).toContain('THIRD-PARTY SOFTWARE NOTICES');
  });

  it('shows the empty state for blank notices', async () => {
    const user = userEvent.setup();
    notices.text = '  \n';
    await user.click(renderAbout());
    expect(await screen.findByText(t('settings.about.licences.empty.title'))).toBeInTheDocument();
  });
});
