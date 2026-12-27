/**
 * Settings sections contributed by features (manifest `settingsSections`): each renders as a titled section in the
 * settings dialog around its lazily loaded rows, in the order given (the dialog's group, sorted by `order`).
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { FeatureSettingsSections } from '../../../src/app/features/FeatureSettingsSections.tsx';
import { settingsSectionViews } from '../../../src/app/features/settings-sections.ts';
import { t, type CopyText } from '../../../src/copy/index.ts';
import { Text } from '@cuckcode/ui';

const ROW_A = 'Row of section A' as CopyText;
const ROW_B = 'Row of section B' as CopyText;

afterEach(() => {
  cleanup();
});

describe('FeatureSettingsSections', () => {
  it('renders each section titled, with its lazily loaded rows, in the given order', async () => {
    const views = settingsSectionViews([
      {
        id: 'a-first',
        titleKey: 'settings.general.title',
        group: 'general',
        order: 1,
        load: () => Promise.resolve({ Component: () => <Text>{ROW_A}</Text> }),
      },
      {
        id: 'b-second',
        titleKey: 'settings.notifications.title',
        group: 'general',
        order: 2,
        load: () => Promise.resolve({ Component: () => <Text>{ROW_B}</Text> }),
      },
    ]);
    render(<FeatureSettingsSections sections={views} />);
    const headings = screen.getAllByRole('heading', { level: 3 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      t('settings.general.title'),
      t('settings.notifications.title'),
    ]);
    const first = screen.getByRole('region', { name: t('settings.general.title') });
    expect(first).toHaveAttribute('id', 'settings-a-first');
    expect(await within(first).findByText(ROW_A)).toBeInTheDocument();
    expect(
      await within(screen.getByRole('region', { name: t('settings.notifications.title') })).findByText(ROW_B),
    ).toBeInTheDocument();
  });

  it('renders nothing without sections (the app today)', () => {
    const { container } = render(<FeatureSettingsSections sections={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
