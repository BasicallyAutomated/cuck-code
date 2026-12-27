import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ScopeList } from './ScopeList.tsx';

afterEach(cleanup);

const label = t('gallery.developers.scopeList.label');

describe('ScopeList', () => {
  it('a named region; each group a heading over its list; empty groups are left out', () => {
    render(
      <ScopeList
        label={label}
        groups={[
          {
            id: 'read',
            title: t('platform.scopeAccess.read'),
            scopes: [{ id: 'a', title: t('platform.scopes.filesRead.title') }],
          },
          { id: 'write', title: t('platform.scopeAccess.write'), scopes: [] },
        ]}
      />,
    );
    const region = screen.getByRole('region', { name: label });
    expect(within(region).getByRole('heading', { level: 3, name: t('platform.scopeAccess.read') })).toBeVisible();
    expect(within(region).getByRole('list', { name: t('platform.scopeAccess.read') })).toHaveTextContent(
      t('platform.scopes.filesRead.title'),
    );
    expect(within(region).queryByRole('heading', { name: t('platform.scopeAccess.write') })).toBeNull();
  });

  it('says so when there is nothing', () => {
    render(<ScopeList label={label} groups={[{ id: 'none', scopes: [] }]} empty={t('ui.consentPanel.nothing')} />);
    expect(screen.getByText(t('ui.consentPanel.nothing'))).toBeVisible();
  });
});
