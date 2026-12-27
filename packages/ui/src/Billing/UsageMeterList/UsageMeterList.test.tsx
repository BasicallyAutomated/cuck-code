import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { UsageMeterList } from './UsageMeterList.tsx';

afterEach(cleanup);

describe('UsageMeterList', () => {
  it('is a named list with one meter per item', () => {
    render(
      <UsageMeterList
        label={t('gallery.billing.usageMeterList.label')}
        meters={[
          { id: 'messages', label: t('gallery.billing.usageMeter.messages'), used: 1, limit: 10 },
          { id: 'seats', label: t('gallery.billing.usageMeter.seats'), used: 1, limit: null },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: t('gallery.billing.usageMeterList.label') });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getByRole('meter', { name: t('gallery.billing.usageMeter.messages') })).toBeInTheDocument();
  });
});
