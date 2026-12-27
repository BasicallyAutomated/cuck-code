import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ConsentPanel } from './ConsentPanel.tsx';

afterEach(cleanup);

describe('ConsentPanel', () => {
  it('the header, "{name} will be able to:", the permissions, the notes, then the settings slot', () => {
    render(
      <ConsentPanel
        subject={{ name: 'Word count', publisher: 'Samples', verified: true, icon: 'plugin' }}
        groups={[
          {
            id: 'can',
            title: t('platform.pluginGroups.permissions'),
            scopes: [{ id: 'n', title: t('platform.permissions.notify.title') }],
          },
        ]}
        notes={[t('gallery.developers.consentPanel.note')]}
      >
        <p>{t('gallery.developers.consentDialog.open')}</p>
      </ConsentPanel>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Word count' })).toBeVisible();
    expect(screen.getByText(t('ui.consentPanel.intro', { name: 'Word count' }))).toBeVisible();
    expect(
      screen.getByRole('region', { name: t('ui.consentPanel.scopesLabel', { name: 'Word count' }) }),
    ).toHaveTextContent(t('platform.permissions.notify.title'));
    expect(screen.getByText(t('gallery.developers.consentPanel.note'))).toBeVisible();
    expect(screen.getByText(t('gallery.developers.consentDialog.open'))).toBeVisible();
  });
});
