/**
 * `CAPABILITIES.code` switched off: no workspace in the mock backend (every code endpoint answers `unavailable`, no
 * agent stream, realtime actions ignored), and the app's read site offers nothing.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: false, localMode: true, terminal: true, git: true, tests: true, languageServer: true },
  }),
);
import { codeWorkspaceSwitches, startSessionRequest } from '../../../src/app/code/switches.ts';
import { SAMPLE_PROJECT_ID, SAMPLE_SESSION_ID } from '../../../src/mocks/code.mock.ts';
import { backend, ctx, disposeMockBackends, failure } from '../api/mock-harness.ts';

afterEach(() => {
  disposeMockBackends();
});

describe('code.enabled off', () => {
  it('the mock backend has no workspace: endpoints answer unavailable, the agent stream is refused', async () => {
    const api = backend();
    expect(await failure(api.listCodeProjects({ limit: 10 }, ctx()))).toMatchObject({ code: 'unavailable' });
    expect(await failure(api.readCodeFile(SAMPLE_PROJECT_ID, { path: 'README.md' }, ctx()))).toMatchObject({
      code: 'unavailable',
    });
    expect(
      await failure(
        api.startStream(
          {
            kind: 'code',
            sessionId: SAMPLE_SESSION_ID,
            streamId: 's1',
            request: { clientMessageId: 'u', assistantClientMessageId: 'a', content: 'fix the failing test' },
          },
          { ...ctx(), onEvent: () => undefined },
        ),
      ),
    ).toMatchObject({ code: 'unavailable' });
    expect(() => {
      api.sendRealtime({ type: 'code.lsp.close', projectId: SAMPLE_PROJECT_ID, path: 'a' });
    }).not.toThrow();
  });

  it('the app offers nothing, whatever the other switches say', () => {
    const switches = codeWorkspaceSwitches('tauri');
    expect(switches).toEqual({
      enabled: false,
      localMode: false,
      terminal: false,
      git: false,
      tests: false,
      languageServer: false,
      toolsets: [],
    });
    expect(startSessionRequest(switches, { local: true })).toMatchObject({ toolHost: 'server', toolsets: [] });
  });
});
