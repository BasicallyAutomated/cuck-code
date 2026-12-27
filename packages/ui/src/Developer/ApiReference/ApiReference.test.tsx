import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ApiReference } from './ApiReference.tsx';

afterEach(cleanup);

describe('ApiReference', () => {
  it('search, the count, the index and the detail slot in one named region', async () => {
    const onQueryChange = vi.fn();
    const onSelect = vi.fn();
    render(
      <ApiReference
        label={t('gallery.developers.apiReference.label')}
        groups={[{ id: 'apps', title: 'apps', endpoints: [{ id: 'listApps', method: 'GET', path: '/v1/apps' }] }]}
        selectedId="listApps"
        onSelect={onSelect}
        query=""
        onQueryChange={onQueryChange}
        detail={<p>{t('gallery.developers.apiReference.caption')}</p>}
      />,
    );
    expect(screen.getByRole('region', { name: t('gallery.developers.apiReference.label') })).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.apiReference.count.one'));
    expect(screen.getByRole('navigation', { name: t('ui.apiReference.endpoints') })).toBeVisible();
    expect(screen.getByText(t('gallery.developers.apiReference.caption'))).toBeVisible();
    await userEvent.type(screen.getByRole('searchbox', { name: t('ui.apiReference.search') }), 'a');
    expect(onQueryChange).toHaveBeenCalledWith('a');
  });
});
