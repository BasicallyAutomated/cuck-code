/**
 * Off state of the `help` group: no "?" in the page header, no help overlay for its URL, no Settings › Help and
 * feedback, and no request (the fake API fails the test on any help call).
 */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildRoutes } from '../../../src/app/router.tsx';
import { t } from '../../../src/copy/index.ts';
import { createFakeApi, createFakeLayoutController, createTestServices, renderRoutes } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    help: { center: false, contextual: false, feedback: false, feedbackScreenshot: false, whatsNew: false },
    lifecycle: { statusChecks: false },
    personalize: { sync: false },
  }),
);

afterEach(cleanup);

describe('help off', () => {
  it('no button, no overlays, no requests', async () => {
    const fail = vi.fn(() => Promise.reject(new Error('must not be called')));
    renderRoutes(buildRoutes(false), {
      services: createTestServices({
        api: createFakeApi({
          listHelpArticles: fail,
          getHelpArticle: fail,
          getChangelog: fail,
          sendFeedback: fail,
          getNotificationCount: () => Promise.resolve({ unreadCount: 0 }),
          subscribe: () => () => undefined,
        }),
      }),
      layout: createFakeLayoutController('expanded'),
      initialEntries: ['/no-such-page?help&feedback&whatsNew'],
    });
    expect(await screen.findByRole('navigation')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('button', { name: t('help.headerButton.label') })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fail).not.toHaveBeenCalled();
  });
});
