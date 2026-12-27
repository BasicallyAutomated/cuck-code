/**
 * The kit's data adapter has more than one implementation, and they all pass one suite
 * (packages/ui/src/adapters/conformance/workspace.ts): the server workspace over the mock API (the in-process mock
 * server, through the SDK's typed client), and the desktop's local mode on a real folder. The real server joins at A1.13.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';
import { createServerWorkspace } from '../../../../src/features/code/backend/server-backend.ts';
import { openLocalWorkspace } from '../../../../src/app/code/local/local-workspace.ts';
import { workspaceBackendConformance } from '../../../../packages/ui/src/adapters/conformance/workspace.ts';
import { createClient } from '../../../../packages/sdk/src/client.ts';
import { mockTransport } from '../../../../packages/sdk/src/transports.ts';
import { createNodeToolHost } from '../../../../packages/tool-host/src/node/index.ts';
import type { LocalSessionEvent, LocalToolSession, PlatformLocalTools } from '../../../../src/platform/index.ts';
import type { ApiClient } from '../../../../src/api/index.ts';
import { LOCAL_TEST_COMMAND, writeLocalProject } from '../../../fixtures/local-project.ts';

workspaceBackendConformance('server workspace over the mock API', async () => {
  const client = createClient(mockTransport());
  const projects = await client.api.listCodeProjects({ limit: 1 });
  const projectId = projects.data[0]?.id;
  if (projectId === undefined) throw new Error('the mock API has no code project');
  // The app's ApiClient is the typed endpoints plus the realtime pair; the SDK client carries the same pair under other names.
  const api = Object.assign(Object.create(client.api) as object, {
    subscribe: (listener: Parameters<typeof client.subscribe>[0]) => client.subscribe(listener),
    sendRealtime: (action: Parameters<typeof client.sendCodeAction>[0]) => {
      client.sendCodeAction(action);
    },
  }) as unknown as ApiClient;
  const backend = createServerWorkspace({ api, projectId, languageServer: false });
  return {
    backend,
    cleanup: () => {
      client.dispose();
      return Promise.resolve();
    },
  };
});

workspaceBackendConformance('local workspace on a real folder', async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'conformance-local-'));
  const root = path.join(base, 'tiny-math');
  await writeLocalProject(root);
  const hosts: { dispose(): Promise<void> }[] = [];
  const tools: PlatformLocalTools = {
    folders: () => Promise.resolve([]),
    grant: () => Promise.resolve(null),
    revoke: () => Promise.resolve(),
    configure: () => Promise.reject(new Error('invalid')),
    open: async (_projectId, onEvent: (event: LocalSessionEvent) => void): Promise<LocalToolSession> => {
      const host = await createNodeToolHost({
        root,
        tests: { command: LOCAL_TEST_COMMAND },
        git: false,
        permissions: { mode: 'bypass', allowBypass: true },
      });
      hosts.push(host);
      const off = host.subscribe((event) => {
        onEvent(event);
      });
      return {
        hello: host.hello(),
        call: (call, options) => host.call(call, options),
        answer: () => Promise.resolve(),
        setMode: () => Promise.resolve(),
        audit: () => Promise.resolve(host.audit.entries()),
        close: async () => {
          off();
          await host.dispose();
        },
      };
    },
  };
  const api = { sendCodeMessage: vi.fn(), submitCodeToolResult: vi.fn() } as unknown as Parameters<
    typeof openLocalWorkspace
  >[0]['api'];
  const backend = await openLocalWorkspace({ api, tools, projectId: 'p' });
  return { backend, cleanup: () => rm(base, { recursive: true, force: true }) };
});
