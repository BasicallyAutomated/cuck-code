/** Settings › Language (capability `i18n.languagePicker` on): the languages by name; a choice is stored and reloads. */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { LanguageSection } from '../../../src/app/i18n/LanguageSection.tsx';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { t } from '../../../src/copy/index.ts';
import { readLocalePreference, availableLocales } from '../../../src/copy/locale.ts';
import { storageRemove, storageSet } from '../../../src/lib/storage.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { i18n: { languagePicker: true } }),
);

afterEach(() => {
  cleanup();
  storageRemove(STORAGE_KEYS.locale);
});

describe('Settings › Language', () => {
  it('is a settings section', () => {
    expect(SHELL_SETTINGS_SECTIONS.map((section) => section.id)).toContain('shell-language');
  });

  it('lists "System default" and each language in its own name; a choice is stored and reloads the app', async () => {
    const user = userEvent.setup();
    const reload = vi.fn();
    render(
      <TestProviders services={createTestServices()}>
        <LanguageSection reload={reload} />
      </TestProviders>,
    );
    const select = screen.getByRole('combobox', { name: t('platform.language.label') });
    expect(select).toHaveValue('system');
    expect(screen.getByRole('option', { name: t('platform.language.names.de') })).toBeInTheDocument();
    await user.selectOptions(select, 'de');
    expect(readLocalePreference(availableLocales(true))).toBe('de');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('a stored choice the build no longer offers reads as the system default', () => {
    storageSet(STORAGE_KEYS.locale, 'xx');
    expect(readLocalePreference(availableLocales(true))).toBe('system');
  });
});
