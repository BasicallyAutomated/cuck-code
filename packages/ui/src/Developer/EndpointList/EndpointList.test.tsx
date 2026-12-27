import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { EndpointList } from './EndpointList.tsx';

afterEach(cleanup);

const label = t('ui.apiReference.endpoints');

describe('EndpointList', () => {
  it('a navigation landmark; each tag a heading over its rows; choosing a row selects it', async () => {
    const onSelect = vi.fn();
    render(
      <EndpointList
        label={label}
        selectedId="b"
        onSelect={onSelect}
        groups={[
          {
            id: 'developers',
            title: 'developers',
            endpoints: [
              { id: 'a', method: 'GET', path: '/v1/webhooks' },
              { id: 'b', method: 'POST', path: '/v1/webhooks' },
            ],
          },
          { id: 'empty', title: 'empty', endpoints: [] },
        ]}
      />,
    );
    const nav = screen.getByRole('navigation', { name: label });
    expect(within(nav).getByRole('heading', { name: 'developers' })).toBeVisible();
    expect(within(nav).queryByRole('heading', { name: 'empty' })).toBeNull();
    const rows = within(nav).getAllByRole('button');
    expect(rows[1]).toHaveAttribute('aria-current', 'true');
    await userEvent.click(rows[0] as HTMLElement);
    expect(onSelect).toHaveBeenCalledWith('a');
  });

  it('says when nothing matches', () => {
    render(
      <EndpointList
        label={label}
        groups={[]}
        selectedId={null}
        onSelect={vi.fn()}
        empty={t('ui.apiReference.noMatch')}
      />,
    );
    expect(screen.getByText(t('ui.apiReference.noMatch'))).toBeVisible();
  });
});
