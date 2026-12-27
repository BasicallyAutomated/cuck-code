/**
 * `code.localMode` off (on by default since L.15; pinned off here): no Settings › Local folders, sessions always run
 * on the server's sandbox, even in the desktop app.
 */
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: false },
  }),
);
import { codeWorkspaceSwitches, localModeRequested, startSessionRequest } from '../../../src/app/code/switches.ts';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';

describe('code.localMode off', () => {
  it('contributes no settings section and never starts a client-hosted session', () => {
    expect(SHELL_SETTINGS_SECTIONS.map((section) => section.id)).not.toContain('shell-local-folders');
    const switches = codeWorkspaceSwitches('tauri');
    expect(switches.localMode).toBe(false);
    expect(startSessionRequest(switches, { local: true }).toolHost).toBe('server');
  });

  it('reads the dev/e2e override only from `?localMode`', () => {
    expect(localModeRequested('?localMode')).toBe(true);
    expect(localModeRequested('?settings')).toBe(false);
  });
});
