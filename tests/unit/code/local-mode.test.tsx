/**
 * Desktop local mode ON (`code.localMode` pinned true): one agent turn on a real folder — the mock backend's agent
 * in a client-hosted session, its tool requests run by a real tool host on a temp folder (the Node host here; the
 * desktop app's Rust host passes the same conformance suite and has its own native spec), the user answering the
 * host's permission prompts — and Settings › Local folders over a fake `Platform.localTools`.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    // The turn runs the project's tests, so the test toolset is on too.
    code: { enabled: true, localMode: true, tests: true },
  }),
);
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import type { CodeProject, FileEditPart, TestRunPart } from '../../../src/api/contract/index.ts';
import { createLocalDrive } from '../../../src/app/code/local/local-drive.ts';
import { LocalFoldersSection } from '../../../src/app/code/local/LocalFoldersSection.tsx';
import { toCodeToolResult } from '../../../src/app/code/local/local-turn.ts';
import { answeredPart, toPermissionPart } from '../../../src/app/code/local/permissions.ts';
import { codeWorkspaceSwitches } from '../../../src/app/code/switches.ts';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { t } from '../../../src/copy/index.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import type {
  LocalFolder,
  LocalSessionEvent,
  LocalToolSession,
  PlatformLocalTools,
} from '../../../src/platform/index.ts';
import { createNodeToolHost, type NodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import type { PermissionDecision } from '../../../packages/tool-host/src/protocol/index.ts';
import { LOCAL_TEST_COMMAND, writeLocalProject } from '../../fixtures/local-project.ts';
import { createFakeApi, createFakePlatform, createTestServices, TestProviders } from '../shell/harness.tsx';

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  cleanup();
  await Promise.all(cleanups.splice(0).map((run) => run()));
}, 60_000);

/** `Platform.localTools` over the Node host on `root`: its prompts become `permission` events, as on the desktop. */
function nodeLocalTools(root: string): { readonly tools: PlatformLocalTools; readonly host: () => NodeToolHost } {
  let opened: NodeToolHost | null = null;
  const tools: PlatformLocalTools = {
    folders: () => Promise.resolve([]),
    grant: () => Promise.resolve(null),
    revoke: () => Promise.resolve(),
    configure: () => Promise.reject(new Error('invalid')),
    open: async (_projectId, onEvent: (event: LocalSessionEvent) => void): Promise<LocalToolSession> => {
      const answers = new Map<string, (decision: PermissionDecision) => void>();
      const host = await createNodeToolHost({
        root,
        tests: { command: LOCAL_TEST_COMMAND },
        pty: null,
        permissions: {
          mode: 'ask',
          ask: (request) =>
            new Promise<PermissionDecision>((resolve) => {
              answers.set(request.requestId, resolve);
              onEvent({ kind: 'permission', request });
            }),
        },
      });
      opened = host;
      cleanups.push(() => host.dispose());
      return {
        hello: host.hello(),
        call: (call, options) => host.call(call, options),
        answer: (requestId, decision) => {
          answers.get(requestId)?.(decision);
          return Promise.resolve();
        },
        setMode: (mode) => {
          host.permissions.setMode(mode);
          return Promise.resolve();
        },
        audit: () => Promise.resolve(host.audit.entries()),
        close: () => host.dispose(),
      };
    },
  };
  return {
    tools,
    host: () => {
      if (!opened) throw new Error('not opened');
      return opened;
    },
  };
}

async function localProject(): Promise<string> {
  const base = await mkdtemp(path.join(os.tmpdir(), 'local-mode-'));
  cleanups.push(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'tiny-math');
  await writeLocalProject(root);
  return root;
}

function inProcessApi(): ApiClientHandle {
  const handle = createInProcessApiClient({
    scenario: { global: null, endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  cleanups.push(() => {
    handle.dispose();
    return Promise.resolve();
  });
  return handle;
}

describe('an agent turn on a local folder', () => {
  it('fixes the failing test on disk once the user allows the edit and the test run', async () => {
    const root = await localProject();
    const { tools, host } = nodeLocalTools(root);
    const drive = createLocalDrive({
      api: inProcessApi().client,
      tools,
      projectId: SAMPLE_PROJECT_ID,
      switches: codeWorkspaceSwitches('tauri'),
    });
    const asked: string[] = [];
    drive.subscribe(() => {
      for (const part of drive.state().permissions) {
        if (part.status !== 'pending') continue;
        asked.push(`${part.action} ${part.target}`);
        void drive.answer(part.id, 'allow_once');
      }
    });
    const outcome = await drive.send('fix the failing test', 'ask');
    expect(outcome?.kind).toBe('completed');
    expect(asked).toEqual(['edit src/math.ts', `execute ${LOCAL_TEST_COMMAND}`]);
    expect(await readFile(path.join(root, 'src/math.ts'), 'utf8')).toContain('return a + b;');
    const state = drive.state();
    expect(state.status).toBe('completed');
    expect(state.parts.find((part): part is FileEditPart => part.type === 'file_edit')?.status).toBe('applied');
    const tests = state.parts.find((part): part is TestRunPart => part.type === 'test_run');
    expect(tests).toMatchObject({ status: 'passed', summary: { total: 3, passed: 3, failed: 0 } });
    expect(state.reply).toContain('All tests pass now');
    expect(
      host()
        .audit.entries()
        .map((entry) => [entry.tool, entry.decision]),
    ).toEqual(
      expect.arrayContaining([
        ['fs.edit', 'allow_once'],
        ['test.run', 'allow_once'],
      ]),
    );
    await drive.dispose();
  }, 60_000);

  it('leaves the folder as it was when the user denies the edit', async () => {
    const root = await localProject();
    const { tools } = nodeLocalTools(root);
    const drive = createLocalDrive({
      api: inProcessApi().client,
      tools,
      projectId: SAMPLE_PROJECT_ID,
      switches: codeWorkspaceSwitches('tauri'),
    });
    drive.subscribe(() => {
      const pending = drive.state().permissions.find((part) => part.status === 'pending');
      if (pending) void drive.answer(pending.id, 'deny');
    });
    const outcome = await drive.send('fix the failing test', 'ask');
    expect(outcome?.kind).toBe('completed');
    expect(await readFile(path.join(root, 'src/math.ts'), 'utf8')).toContain('return a - b;');
    expect(drive.state().permissions.map((part) => part.status)).toEqual(['denied']);
    expect(drive.state().parts.find((part) => part.type === 'file_edit')).toMatchObject({ status: 'rejected' });
    await drive.dispose();
  }, 60_000);

  it('maps local requests to permission parts and tool results to the API shape', () => {
    const part = toPermissionPart({
      requestId: 'perm-1',
      callId: 'c1',
      tool: 'cmd.run',
      category: 'execute',
      target: 'pnpm test',
      cwd: '.',
      sessionRule: 'pnpm test:*',
      options: ['allow_once', 'allow_session', 'deny'],
    });
    expect(part).toMatchObject({ type: 'permission_request', id: 'perm-1', action: 'execute', status: 'pending' });
    expect(answeredPart(part, 'allow_session')).toMatchObject({ status: 'allowed', decision: 'allow_session' });
    expect(answeredPart(part, 'deny')).toMatchObject({ status: 'denied', decision: 'deny' });
    expect(
      toCodeToolResult({ ok: false, error: { code: 'outside_root', message: 'the path leaves the project root' } }),
    ).toEqual({ ok: false, error: { code: 'outside_root', message: 'the path leaves the project root' } });
  });
});

// ── Settings › Local folders ──────────────────────────────────────────────────────────────────────────

const PROJECT = {
  id: 'proj-1',
  scope: 'org',
  name: 'tiny-math',
  description: '',
  permissionMode: 'ask',
  settings: {
    testCommand: 'pnpm test',
    allowCommands: [],
    denyCommands: [],
    protectedPaths: [],
    runGitHooks: false,
    testPolicy: 'speed-first',
    network: 'off',
    networkAllow: [],
    networkBlock: [],
    networkAssets: true,
    relatedProjects: [],
    defaultWorkerModel: null,
    chatLanes: false,
    licences: {},
  },
  branch: 'main',
  createdAt: '2026-10-16T00:00:00.000Z',
  updatedAt: '2026-10-16T00:00:00.000Z',
  lastOpenedAt: null,
} as const satisfies CodeProject;

const GRANTED: LocalFolder = {
  projectId: PROJECT.id,
  name: 'tiny-math',
  path: '/home/dev/tiny-math',
  grantedAt: 1,
  settings: { mode: 'ask', testCommand: 'pnpm test', runGitHooks: false },
  available: true,
};

function fakeTools(folders: readonly LocalFolder[] = []) {
  return {
    folders: vi.fn<PlatformLocalTools['folders']>(() => Promise.resolve(folders)),
    grant: vi.fn<PlatformLocalTools['grant']>(() =>
      Promise.resolve({ ...GRANTED, settings: { ...GRANTED.settings, testCommand: null } }),
    ),
    revoke: vi.fn<PlatformLocalTools['revoke']>(() => Promise.resolve()),
    configure: vi.fn<PlatformLocalTools['configure']>((_projectId, settings) =>
      Promise.resolve({ ...GRANTED, settings }),
    ),
    open: vi.fn<PlatformLocalTools['open']>(() => Promise.reject(new Error('failed'))),
  } satisfies PlatformLocalTools;
}

function renderSection(localTools: PlatformLocalTools | undefined) {
  const services = createTestServices({
    platform: createFakePlatform(localTools === undefined ? {} : { localTools }),
    api: createFakeApi({
      listCodeProjects: () => Promise.resolve({ data: [PROJECT], prevCursor: null, nextCursor: null }),
    }),
  });
  render(
    <TestProviders services={services}>
      <LocalFoldersSection />
    </TestProviders>,
  );
}

describe('Settings › Local folders', () => {
  it('is contributed to the settings dialog', () => {
    expect(SHELL_SETTINGS_SECTIONS.map((section) => section.id)).toContain('shell-local-folders');
  });

  it('grants a folder through the platform picker, starting it with the project’s test command', async () => {
    const tools = fakeTools();
    renderSection(tools);
    await userEvent.click(await screen.findByRole('button', { name: t('localMode.settings.choose') }));
    await waitFor(() => {
      expect(tools.grant).toHaveBeenCalledWith(
        PROJECT.id,
        t('localMode.settings.pickerTitle', { project: PROJECT.name }),
      );
    });
    await waitFor(() => {
      expect(tools.configure).toHaveBeenCalledWith(PROJECT.id, expect.objectContaining({ testCommand: 'pnpm test' }));
    });
    expect(await screen.findByText(GRANTED.path)).toBeTruthy();
    expect(screen.getByRole('button', { name: t('localMode.settings.change') })).toBeTruthy();
  });

  it('configures the mode and git hooks, and revokes after confirming', async () => {
    const tools = fakeTools([GRANTED]);
    renderSection(tools);
    await userEvent.click(await screen.findByRole('button', { name: t('localMode.settings.mode.plan') }));
    await waitFor(() => {
      expect(tools.configure).toHaveBeenLastCalledWith(PROJECT.id, expect.objectContaining({ mode: 'plan' }));
    });
    await userEvent.click(screen.getByRole('switch', { name: t('localMode.settings.gitHooks.label') }));
    await waitFor(() => {
      expect(tools.configure).toHaveBeenLastCalledWith(PROJECT.id, expect.objectContaining({ runGitHooks: true }));
    });
    await userEvent.click(screen.getByRole('button', { name: t('localMode.settings.revoke') }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: t('localMode.settings.revokeConfirm.confirm') }));
    await waitFor(() => {
      expect(tools.revoke).toHaveBeenCalledWith(PROJECT.id);
    });
    expect(await screen.findByText(t('localMode.settings.noFolder'))).toBeTruthy();
  });

  it('says where local mode is available when the platform has none', () => {
    renderSection(undefined);
    expect(screen.getByText(t('localMode.settings.notHere'))).toBeTruthy();
  });
});
