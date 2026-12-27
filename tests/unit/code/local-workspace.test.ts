/**
 * The Code tab's local-mode backend (src/app/code/local/local-workspace.ts) on a real folder: `Platform.localTools`
 * over the Node tool host (the desktop app's Rust host passes the same conformance suite). The user's own actions
 * (save, search, a terminal, a test run) run on the `ui` session, whose prompts are answered "allow once" for
 * them; the agent's prompts are the user's; dispose closes every terminal and both sessions.
 */
import { mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openLocalWorkspace, type LocalWorkspaceOptions } from '../../../src/app/code/local/local-workspace.ts';
import { CODE_FILE_BYTES_MAX, type CodeTestRun } from '../../../src/api/contract/index.ts';
import type { LocalSessionEvent, LocalToolSession, PlatformLocalTools } from '../../../src/platform/index.ts';
import { createNodeToolHost, type NodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import type { PermissionDecision } from '../../../packages/tool-host/src/protocol/index.ts';
import { LOCAL_TEST_COMMAND, writeLocalProject } from '../../fixtures/local-project.ts';

const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((run) => run()));
}, 60_000);

/** `Platform.localTools` over Node hosts on `root` (one per opened session), in `ask` mode like the desktop. */
function nodeLocalTools(root: string) {
  const hosts: NodeToolHost[] = [];
  const prompts: string[] = [];
  const closed = vi.fn();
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
        git: false,
        permissions: {
          mode: 'ask',
          ask: (request) =>
            new Promise<PermissionDecision>((resolve) => {
              prompts.push(request.tool);
              answers.set(request.requestId, resolve);
              onEvent({ kind: 'permission', request });
            }),
        },
      });
      hosts.push(host);
      const off = host.subscribe((event) => {
        onEvent(event);
      });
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
        close: async () => {
          off();
          closed();
          await host.dispose();
        },
      };
    },
  };
  return { tools, hosts, prompts, closed };
}

async function localProject(): Promise<string> {
  const base = await mkdtemp(path.join(os.tmpdir(), 'local-workspace-'));
  cleanups.push(() => rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'tiny-math');
  await writeLocalProject(root);
  return root;
}

/** No agent turn here: the API is never called. */
const api = { sendCodeMessage: vi.fn(), submitCodeToolResult: vi.fn() } as unknown as LocalWorkspaceOptions['api'];

/** A workspace's `readBytes` (the local one always has it), bound to the workspace. */
function readBytesOf(backend: Awaited<ReturnType<typeof openLocalWorkspace>>): (rel: string) => Promise<Blob> {
  const { readBytes } = backend;
  if (readBytes === undefined) throw new Error('the local workspace has no readBytes');
  return (rel) => readBytes.call(backend, rel);
}

describe('the local workspace backend', () => {
  it('lists, reads, searches and saves on the folder; the user’s own write is allowed once without a prompt', async () => {
    const root = await localProject();
    const local = nodeLocalTools(root);
    const backend = await openLocalWorkspace({ api, tools: local.tools, projectId: 'p' });
    expect(backend).toMatchObject({ kind: 'local', toolHost: 'client', language: null });
    const listing = await backend.listDir(undefined);
    expect(listing.entries.map((entry) => entry.path)).toEqual(expect.arrayContaining(['src', 'README.md']));
    expect((await backend.listFiles('mts')).paths).toContain('src/math.ts');
    const file = await backend.readFile('src/math.ts');
    expect(file.content).toContain('a - b');
    const found = await backend.search({ q: 'formatDuration' });
    expect(found.matches.map((match) => match.path)).toContain('src/format.ts');
    const changed = vi.fn();
    backend.onFilesChanged(changed);
    await backend.writeFile({
      path: 'src/math.ts',
      content: file.content.replace('a - b', 'a + b'),
      baseEtag: file.etag,
    });
    expect(await readFile(path.join(root, 'src/math.ts'), 'utf8')).toContain('a + b');
    expect(changed).toHaveBeenCalledWith(['src/math.ts']);
    // The host asked (ask mode), and the ui session answered for the user.
    expect(local.prompts).toContain('fs.write');
    // A stale etag is still a conflict.
    await expect(backend.writeFile({ path: 'src/math.ts', content: 'x', baseEtag: file.etag })).rejects.toMatchObject({
      body: { code: 'conflict' },
    });
    await backend.dispose();
  }, 30_000);

  it('runs the tests with live cases, and a terminal on the folder; dispose ends them and both sessions', async () => {
    const root = await localProject();
    const local = nodeLocalTools(root);
    const backend = await openLocalWorkspace({ api, tools: local.tools, projectId: 'p' });
    const run = await backend.runTests();
    const finished = await new Promise<CodeTestRun>((resolve) => {
      run.subscribe((next) => {
        if (next.status !== 'running') resolve(next);
      });
    });
    // The sample's add() is broken: one failure out of three.
    expect(finished).toMatchObject({ status: 'failed', summary: { total: 3, failed: 1, passed: 2 } });
    expect(run.log()).not.toBe('');

    const terminal = await backend.openTerminal({ cols: 80, rows: 24 });
    const output = new Promise<string>((resolve) => {
      terminal.output.subscribe((data) => {
        if (data.includes('hello-local')) resolve(data);
      });
    });
    terminal.input('echo hello-local\n');
    await expect(output).resolves.toContain('hello-local');
    // The agent's session opens with the first prompt answer or turn; force it through hostPermissions.
    await backend.hostPermissions?.setMode('acceptEdits');
    await backend.dispose();
    expect(local.closed).toHaveBeenCalledTimes(2);
  }, 60_000);
});

describe('the local workspace backend: file bytes', () => {
  it('reads a file over the tool host’s 1 MiB read cap byte for byte, and refuses one over the 256 MB limit', async () => {
    const root = await localProject();
    const original = new Uint8Array(3_000_017);
    for (let at = 0; at < original.length; at += 1) original[at] = (at * 31 + (at >> 8)) & 0xff;
    await writeFile(path.join(root, 'model.bin'), original);
    await writeFile(path.join(root, 'huge.bin'), '');
    await truncate(path.join(root, 'huge.bin'), CODE_FILE_BYTES_MAX + 1);
    const backend = await openLocalWorkspace({ api, tools: nodeLocalTools(root).tools, projectId: 'p' });
    const blob = await readBytesOf(backend)('model.bin');
    expect(blob.size).toBe(original.length);
    expect(Buffer.from(await blob.arrayBuffer()).equals(Buffer.from(original))).toBe(true);
    await expect(readBytesOf(backend)('huge.bin')).rejects.toMatchObject({ body: { code: 'validation' } });
  });

  it('keeps the tool host’s path guard for a part read', async () => {
    const root = await localProject();
    const backend = await openLocalWorkspace({ api, tools: nodeLocalTools(root).tools, projectId: 'p' });
    await expect(readBytesOf(backend)('../outside.bin')).rejects.toBeDefined();
  });
});

describe('a local-mode turn', () => {
  // apphost, 2026-11-25: the session held Qwen, but this path sent no model, so the turn ran the chain's default.
  it('sends the model, the effort and liveActivity the page asked for, as the server-hosted path does', async () => {
    const root = await localProject();
    const local = nodeLocalTools(root);
    const handle = { docId: 'a1', done: Promise.resolve({ kind: 'completed' }), cancel: vi.fn(), detach: vi.fn() };
    const sendCodeMessage = vi.fn((_sessionId: string, _request: object, _options: object) => handle);
    const turnApi = { sendCodeMessage, submitCodeToolResult: vi.fn() } as unknown as LocalWorkspaceOptions['api'];
    const backend = await openLocalWorkspace({ api: turnApi, tools: local.tools, projectId: 'p' });
    const turn = backend.startTurn(
      's1',
      {
        clientMessageId: 'u1',
        assistantClientMessageId: 'a1',
        content: 'hello',
        modelId: 'openai/qwen3.8-27b',
        effort: 'high',
        liveActivity: true,
      },
      () => undefined,
    );
    await turn.done;
    expect(sendCodeMessage).toHaveBeenCalledWith(
      's1',
      expect.objectContaining({ modelId: 'openai/qwen3.8-27b', effort: 'high', liveActivity: true }),
      expect.anything(),
    );
    // Negative control: no pick sends no model (the server then uses the session's saved one).
    backend.startTurn(
      's1',
      { clientMessageId: 'u2', assistantClientMessageId: 'a2', content: 'again' },
      () => undefined,
    );
    await vi.waitFor(() => {
      expect(sendCodeMessage).toHaveBeenCalledTimes(2);
    });
    expect(sendCodeMessage.mock.calls[1]?.[1]).not.toHaveProperty('modelId');
    await backend.dispose();
  }, 30_000);
});
