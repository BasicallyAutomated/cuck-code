/**
 * Settings › Appearance › Theme and Settings › Accessibility (capability group `personalize`, switched on): choosing
 * applies at once through the controller (root attributes) and is stored on the device.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { AccessibilitySection } from '../../../src/app/personalize/AccessibilitySection.tsx';
import { ThemeSetting } from '../../../src/app/personalize/ThemeSetting.tsx';
import { t } from '../../../src/copy/index.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    personalize: { accessibility: true, readingFont: true, themes: true, sync: false },
  }),
);

afterEach(() => {
  cleanup();
  for (const name of [...document.documentElement.attributes].map((attribute) => attribute.name)) {
    if (name.startsWith('data-')) document.documentElement.removeAttribute(name);
  }
});

describe('personalisation settings', () => {
  it('applies and stores accessibility choices', async () => {
    const user = userEvent.setup();
    const services = createTestServices();
    render(
      <TestProviders services={services}>
        <AccessibilitySection />
      </TestProviders>,
    );
    const section = screen.getByRole('region', { name: t('personalize.accessibility.title') });
    const root = document.documentElement;
    await user.click(
      within(section).getByRole('radio', { name: t('personalize.accessibility.textSize.steps.largest') }),
    );
    expect(root.getAttribute('data-text-size')).toBe('largest');
    await user.click(
      within(section).getByRole('switch', { name: t('personalize.accessibility.underlineLinks.label') }),
    );
    expect(root.getAttribute('data-underline-links')).toBe('true');
    const contrast = within(section).getByRole('group', { name: t('personalize.accessibility.contrast.label') });
    await user.click(within(contrast).getByRole('button', { name: t('personalize.accessibility.contrast.more') }));
    expect(root.getAttribute('data-high-contrast')).toBe('true');
    expect(JSON.parse(services.platform.storage.get(STORAGE_KEYS.personalize) ?? '{}')).toMatchObject({
      textSize: 'largest',
      underlineLinks: true,
      contrast: 'more',
    });
  });

  it('lists the selectable themes as cards and applies the chosen one', async () => {
    const user = userEvent.setup();
    render(
      <TestProviders services={createTestServices()}>
        <ThemeSetting />
      </TestProviders>,
    );
    const picker = screen.getByRole('radiogroup', { name: t('personalize.themes.label') });
    const radios = within(picker).getAllByRole('radio');
    expect(radios.length).toBeGreaterThanOrEqual(2);
    expect(radios[0]).toBeChecked();
    const other = radios[1];
    if (other === undefined) throw new Error('no second theme');
    await user.click(other);
    expect(other).toBeChecked();
    expect(document.documentElement.hasAttribute('data-brand-theme')).toBe(true);
  });
});
