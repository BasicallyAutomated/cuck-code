/**
 * The help center in the shell (capability group `help`, all switches on): the page header's "?" opens the panel,
 * which lists the shipped articles' topics and searches them, without a single request (local source); Settings ›
 * Help and feedback lists the entries.
 */
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildRoutes } from '../../../src/app/router.tsx';
import { resetWhatsNewCache } from '../../../src/app/help/whats-new-state.ts';
import { t } from '../../../src/copy/index.ts';
import { createFakeApi, createFakeLayoutController, createTestServices, renderRoutes } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    help: { center: true, contextual: true, feedback: true, feedbackScreenshot: true, whatsNew: true },
    lifecycle: { statusChecks: false },
    personalize: { sync: false },
  }),
);

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetWhatsNewCache();
});

function renderShell(path = '/no-such-page') {
  const listHelpArticles = vi.fn(() => Promise.reject(new Error('the local source asks nothing')));
  const getChangelog = vi.fn(() => Promise.reject(new Error('nothing is unread on a first start')));
  renderRoutes(buildRoutes(false), {
    services: createTestServices({
      api: createFakeApi({
        listHelpArticles,
        getChangelog,
        getNotificationCount: () => Promise.resolve({ unreadCount: 0 }),
        subscribe: () => () => undefined,
      }),
    }),
    layout: createFakeLayoutController('expanded'),
    initialEntries: [path],
  });
  return { listHelpArticles, getChangelog };
}

describe('help center', () => {
  it('opens from the page header, lists the topics and searches the articles', async () => {
    const user = userEvent.setup();
    const calls = renderShell();
    const button = await screen.findByRole('button', { name: t('help.headerButton.label') });
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    await user.click(button);

    const panel = await screen.findByRole('dialog', { name: t('help.panel.title') });
    const topics = await within(panel).findByRole('list', { name: t('help.panel.topics') });
    expect(within(topics).getByRole('button', { name: t('help.categories.basics.title') })).toBeInTheDocument();

    await user.type(within(panel).getByRole('searchbox', { name: t('ui.help.search.label') }), 'contrast');
    expect(within(panel).getByRole('status').textContent).toMatch(/\d+ articles?/);
    expect(within(panel).getByRole('button', { name: /Calm the motion and raise the contrast/ })).toBeInTheDocument();

    // A topic lists its articles; the way back is "Help center".
    await user.clear(within(panel).getByRole('searchbox', { name: t('ui.help.search.label') }));
    await user.click(within(panel).getByRole('button', { name: t('help.categories.personalize.title') }));
    expect(await within(panel).findByRole('heading', { name: t('help.categories.personalize.title') })).toHaveFocus();
    expect(within(panel).getByRole('button', { name: 'Change the theme' })).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: t('help.panel.back') })).toBeInTheDocument();

    expect(calls.listHelpArticles).not.toHaveBeenCalled();
    expect(calls.getChangelog).not.toHaveBeenCalled();
  });

  it("lists What's new, feedback and support in the panel's More help", async () => {
    const user = userEvent.setup();
    renderShell('/no-such-page?help');
    const panel = await screen.findByRole('dialog', { name: t('help.panel.title') });
    const more = await within(panel).findByRole('list', { name: t('help.panel.more') });
    for (const name of [t('help.actions.whatsNew'), t('help.actions.feedback'), t('help.actions.support')]) {
      expect(within(more).getByRole('button', { name })).toBeInTheDocument();
    }
    await user.click(within(more).getByRole('button', { name: t('help.actions.feedback') }));
    // The form opens instead of the panel (one modal at a time).
    expect(await screen.findByRole('dialog', { name: t('help.feedback.title') })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: t('help.panel.title') })).toBeNull();
  });
});
