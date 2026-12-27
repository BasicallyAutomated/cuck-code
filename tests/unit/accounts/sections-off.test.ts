/**
 * The accounts sections with `code.localMode` off (accounts phase 2f): none is registered, so none is listed,
 * searched or loaded, and the access hook asks nothing.
 */
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useAccountAccess, NO_ACCOUNT_ACCESS } from '../../../src/app/shell/account/account-access.ts';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: false },
  }),
);

describe('the accounts sections, switched off', () => {
  it('registers none of them, and the access is nobody’s', () => {
    const ids = SHELL_SETTINGS_SECTIONS.map((section) => section.id);
    for (const id of ['shell-people', 'shell-organization', 'shell-password']) expect(ids).not.toContain(id);
    // Off, the hook is a constant: no session or organisations are asked for (no providers are even needed).
    expect(renderHook(() => useAccountAccess()).result.current).toBe(NO_ACCOUNT_ACCESS);
  });
});
