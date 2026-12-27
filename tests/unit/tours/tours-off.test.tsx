/** `tours.enabled` off: the shell mounts no tour host, so no tour shows even with `?tours` and anchors on the page. */
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShellServices } from '../../../src/app/shell/essentials.tsx';
import { t } from '../../../src/copy/index.ts';
import { Button, TourAnchor } from '@cuckcode/ui';
import { createTestServices, renderRoutes } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    tours: { enabled: false },
  }),
);

afterEach(cleanup);

describe('tours switched off', () => {
  it('no tour, whatever the URL says', async () => {
    renderRoutes(
      [
        {
          path: '/',
          handle: { pageId: 'settings', titleKey: 'shell.routes.settings' },
          element: (
            <>
              <TourAnchor id="shell.nav">
                <Button>{t('shell.routes.settings')}</Button>
              </TourAnchor>
              <ShellServices />
            </>
          ),
        },
      ],
      { services: createTestServices(), initialEntries: ['/?tours'] },
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screen.queryByRole('dialog', { name: t('platform.tours.shell.nav.title') })).toBeNull();
  });
});
