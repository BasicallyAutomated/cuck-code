import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { FeatureList } from './FeatureList.tsx';

afterEach(cleanup);

describe('FeatureList', () => {
  it('lists the items under its name and says which are not included', () => {
    render(
      <FeatureList
        label={t('gallery.billing.featureList.label')}
        items={[
          t('gallery.billing.plans.highlights.messages'),
          { text: t('gallery.billing.plans.highlights.shared'), included: false },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: t('gallery.billing.featureList.label') });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(t('gallery.billing.plans.highlights.messages'));
    expect(items[1]).toHaveTextContent(
      `${t('ui.featureList.notIncluded')} ${t('gallery.billing.plans.highlights.shared')}`,
    );
  });
});
