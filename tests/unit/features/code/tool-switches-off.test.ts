/**
 * `code.git` and `code.languageServer` off (the workspace, terminal and tests on), read through the app's one read
 * site (src/app/code/switches.ts) with no seam values: new agent sessions get no `git` toolset, the workspace hides
 * its git views (the switches it reads say so), and the server backend opened with those switches has no language
 * proxy and asks for no diagnostics. The other tools stay.
 */
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, localMode: false, terminal: true, git: false, tests: true, languageServer: false },
  }),
);
import type { ApiClient } from '../../../../src/api/index.ts';
import type { ApiEvent } from '../../../../src/api/contract/index.ts';
import { codeWorkspaceSwitches, startSessionRequest } from '../../../../src/app/code/switches.ts';
import { createServerWorkspace } from '../../../../src/features/code/backend/server-backend.ts';

describe('code.git and code.languageServer off', () => {
  it('sessions get no git toolset; the other tools stay', () => {
    const switches = codeWorkspaceSwitches('web');
    expect(switches).toMatchObject({ enabled: true, git: false, languageServer: false, terminal: true, tests: true });
    expect(switches.toolsets).toEqual(['files', 'commands', 'tests']);
    expect(startSessionRequest(switches).toolsets).not.toContain('git');
  });

  it('the server backend has no language proxy and never asks for diagnostics', async () => {
    let listener: ((event: ApiEvent) => void) | null = null;
    const raw = {
      subscribe: vi.fn((next: (event: ApiEvent) => void) => {
        listener = next;
        return () => undefined;
      }),
      sendRealtime: vi.fn(),
      getCodeDiagnostics: vi.fn(() => Promise.resolve({ diagnostics: [] })),
    };
    const { languageServer } = codeWorkspaceSwitches('web');
    const backend = createServerWorkspace({ api: raw as unknown as ApiClient, projectId: 'p', languageServer });
    expect(backend.language).toBeNull();
    (listener as ((event: ApiEvent) => void) | null)?.({ type: 'realtime.status', status: 'open' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(raw.getCodeDiagnostics).not.toHaveBeenCalled();
    expect(raw.sendRealtime).not.toHaveBeenCalled();
    await backend.dispose();
  });
});
