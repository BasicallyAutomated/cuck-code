/**
 * The coding workspace's switches (src/app/code/switches.ts), pinned: each tool switch off removes its toolset from
 * new agent sessions; local mode is desktop-only (on by default since L.15; pinned off here, on in the cases that
 * say so).
 */
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: false, terminal: true, git: true, tests: true, languageServer: true },
  }),
);
import { codeWorkspaceSwitches, startSessionRequest } from '../../../src/app/code/switches.ts';

const ALL_ON = { enabled: true, localMode: false, terminal: true, git: true, tests: true, languageServer: true };

describe('codeWorkspaceSwitches', () => {
  it('with everything on, sessions get every toolset and run on the server', () => {
    const switches = codeWorkspaceSwitches('web');
    expect(switches.toolsets).toEqual(['files', 'commands', 'git', 'tests']);
    expect(switches.localMode).toBe(false);
    expect(startSessionRequest(switches, { local: true, title: 'x' })).toEqual({
      toolHost: 'server',
      toolsets: ['files', 'commands', 'git', 'tests'],
      title: 'x',
    });
  });

  it('each tool switch off removes its toolset (and its panel)', () => {
    expect(codeWorkspaceSwitches('web', { ...ALL_ON, terminal: false }).toolsets).toEqual(['files', 'git', 'tests']);
    expect(codeWorkspaceSwitches('web', { ...ALL_ON, git: false })).toMatchObject({
      git: false,
      toolsets: ['files', 'commands', 'tests'],
    });
    expect(codeWorkspaceSwitches('web', { ...ALL_ON, tests: false }).toolsets).toEqual(['files', 'commands', 'git']);
    expect(codeWorkspaceSwitches('web', { ...ALL_ON, languageServer: false }).languageServer).toBe(false);
  });

  it('local mode needs the switch and the desktop app', () => {
    expect(codeWorkspaceSwitches('web', { ...ALL_ON, localMode: true }).localMode).toBe(false);
    const desktop = codeWorkspaceSwitches('tauri', { ...ALL_ON, localMode: true });
    expect(desktop.localMode).toBe(true);
    expect(startSessionRequest(desktop, { local: true }).toolHost).toBe('client');
    expect(startSessionRequest(desktop).toolHost).toBe('server');
  });
});
