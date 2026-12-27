/** `i18n.languagePicker` off: no Language section, and a stored choice is ignored (the system's languages decide). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { availableLocales, readLocalePreference } from '../../../src/copy/locale.ts';
import { storageRemove, storageSet } from '../../../src/lib/storage.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { i18n: { languagePicker: false } }),
);

afterEach(() => {
  storageRemove(STORAGE_KEYS.locale);
});

describe('language picker switched off', () => {
  it('contributes no settings section', () => {
    expect(SHELL_SETTINGS_SECTIONS.map((section) => section.id)).not.toContain('shell-language');
  });

  it('ignores a stored choice', () => {
    storageSet(STORAGE_KEYS.locale, 'de');
    expect(readLocalePreference(availableLocales(true))).toBe('system');
  });
});
