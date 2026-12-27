/**
 * Where this build has no people (capability `code.localMode` off), what only admins are offered is everyone's: the
 * one person runs everything, as before accounts (accounts phase 3d). The Machines tab and the sections that run this
 * machine stay, and the access is known at once (nothing waits for a session).
 */
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { shownTo } from '../../../src/app/features/derive.ts';
import { APP_FEATURES } from '../../../src/app/features/registry.ts';
import { sectionShown } from '../../../src/app/features/settings-sections.ts';
import { NO_ACCOUNT_ACCESS, useAccountAccessState } from '../../../src/app/shell/account/account-access.ts';
import { adminsOnly } from '../../../src/app/shell/account/admins-only.ts';
import { SETTINGS_SECTIONS } from '../../../src/features/settings/settings-registry.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: false },
  }),
);

describe('admins only, in a build without people', () => {
  it('offers everything to the one person: the Machines tab, its commands and every section', () => {
    expect(adminsOnly(NO_ACCOUNT_ACCESS)).toBe(true);
    expect(shownTo(APP_FEATURES.nav, NO_ACCOUNT_ACCESS).map((entry) => entry.id)).toContain('fleet');
    expect(shownTo(APP_FEATURES.commands, NO_ACCOUNT_ACCESS)).toHaveLength(APP_FEATURES.commands.length);
    for (const id of ['governance', 'code-mcp-servers']) {
      const section = SETTINGS_SECTIONS.find((candidate) => candidate.id === id);
      expect(section, id).toBeDefined();
      if (section !== undefined) expect(sectionShown(section, NO_ACCOUNT_ACCESS), id).toBe(true);
    }
  });

  it('knows the access at once (no request)', () => {
    expect(renderHook(() => useAccountAccessState()).result.current).toEqual({
      access: NO_ACCOUNT_ACCESS,
      known: true,
    });
  });
});
