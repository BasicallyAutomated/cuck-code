/**
 * The Code tab's agent conversation (src/features/code/state/agent.ts) on the server's sandbox, against the real
 * MockBackend in-process: the session is found (or started), and the mock's "fix the failing test" scenario runs
 * end to end through the tab's glue — plan → read → checkpoint → edit (accepted from its card) → permission to
 * run the tests (allowed once) → the tests pass — then the checkpoint restores the file (undo).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, {
    code: { enabled: true, tests: true, languageServer: true },
  }),
);
import { createInProcessApiClient, type ApiClientHandle } from '../../../../src/api/index.ts';
import type { AgentPart, FileEditPart, PermissionRequestPart } from '../../../../src/api/contract/index.ts';
import { codeWorkspaceSwitches } from '../../../../src/app/code/switches.ts';
import { createServerWorkspace } from '../../../../src/features/code/backend/server-backend.ts';
import {
  agentParts,
  checkpointsOf,
  createAgentController,
  pendingParts,
  type AgentController,
} from '../../../../src/features/code/state/agent.ts';
import { SAMPLE_PROJECT_ID } from '../../../../src/mocks/code.mock.ts';
import { DEFAULT_SCENARIO } from '../../../../src/mocks/scenario.ts';

const handles: ApiClientHandle[] = [];
const controllers: AgentController[] = [];

afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
  for (const handle of handles.splice(0)) handle.dispose();
});

const markdown = () => ({
  openStream: vi.fn(),
  closeStream: vi.fn(),
  renderMessages: vi.fn(() => Promise.resolve()),
});

function setup() {
  const handle = createInProcessApiClient({
    scenario: DEFAULT_SCENARIO,
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(handle);
  const api = handle.client;
  const backend = createServerWorkspace({ api, projectId: SAMPLE_PROJECT_ID, languageServer: true });
  const onFilesChanged = vi.fn();
  const renderer = markdown();
  const agent = createAgentController({
    api,
    backend,
    markdown: renderer,
    switches: codeWorkspaceSwitches('web'),
    permissionMode: 'ask',
    onFilesChanged,
  });
  controllers.push(agent);
  return { api, backend, agent, onFilesChanged, renderer };
}

/** Waits until the conversation holds a part matching `find`. */
async function partWhere<P extends AgentPart>(
  agent: AgentController,
  find: (part: AgentPart) => part is P,
): Promise<P> {
  return vi.waitFor(
    () => {
      const found = agent.state().messages.flatMap(agentParts).find(find);
      if (!found) throw new Error('not yet');
      return found;
    },
    { timeout: 10_000, interval: 10 },
  );
}

describe('the agent conversation', () => {
  it('opens the project’s server session and its history (rendered as markdown)', async () => {
    const { agent, renderer } = setup();
    await agent.start();
    const state = agent.state();
    expect(state.status).toBe('ready');
    expect(state.session?.toolHost).toBe('server');
    expect(state.messages.length).toBeGreaterThan(0);
    expect(renderer.renderMessages).toHaveBeenCalled();
  });

  it('"fix the failing test" end to end: accept the edit, allow the test run, the tests pass; then undo', async () => {
    const { api, agent, onFilesChanged, renderer } = setup();
    await agent.start();
    const sending = agent.send('fix the failing test', { openFiles: ['src/math.ts'] });
    expect(agent.state().running).toBe(true);
    expect(renderer.openStream).toHaveBeenCalled();

    const edit = await partWhere(
      agent,
      (part): part is FileEditPart => part.type === 'file_edit' && part.status === 'pending',
    );
    expect(pendingParts(agent.state()).map((part) => part.id)).toContain(edit.id);
    await agent.act({ kind: 'edit', editId: edit.id, decision: 'accept' });

    const permission = await partWhere(
      agent,
      (part): part is PermissionRequestPart => part.type === 'permission_request' && part.status === 'pending',
    );
    await agent.act({ kind: 'permission', requestId: permission.id, decision: 'allow_once' });
    await sending;
    // The applied edit refreshed what shows the file.
    expect(onFilesChanged).toHaveBeenCalledWith(['src/math.ts']);

    const state = agent.state();
    expect(state.running).toBe(false);
    expect(state.turnError).toBeNull();
    const parts = state.messages.flatMap(agentParts);
    expect(parts.find((part) => part.type === 'test_run')).toMatchObject({ status: 'passed' });
    expect(pendingParts(state)).toEqual([]);
    expect(renderer.closeStream).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('tests pass'));
    expect((await api.readCodeFile(SAMPLE_PROJECT_ID, { path: 'src/math.ts' })).content).toContain('a + b');

    // Undo: the turn's checkpoint puts the file back.
    const [checkpoint] = checkpointsOf(state);
    expect(checkpoint).toBeDefined();
    await agent.act({ kind: 'restore', checkpointId: checkpoint?.checkpointId ?? '' });
    expect(checkpointsOf(agent.state())[0]?.restoredAt).not.toBeNull();
    expect((await api.readCodeFile(SAMPLE_PROJECT_ID, { path: 'src/math.ts' })).content).toContain('a - b');
  }, 30_000);

  it('rewinds to before a turn: the file goes back and the turn leaves the conversation (A2.16)', async () => {
    const { api, agent, onFilesChanged } = setup();
    await agent.start();
    const before = agent.state().messages.length;
    const sending = agent.send('fix the failing test');
    const edit = await partWhere(
      agent,
      (part): part is FileEditPart => part.type === 'file_edit' && part.status === 'pending',
    );
    await agent.act({ kind: 'edit', editId: edit.id, decision: 'accept' });
    const permission = await partWhere(
      agent,
      (part): part is PermissionRequestPart => part.type === 'permission_request' && part.status === 'pending',
    );
    await agent.act({ kind: 'permission', requestId: permission.id, decision: 'allow_once' });
    await sending;
    expect((await api.readCodeFile(SAMPLE_PROJECT_ID, { path: 'src/math.ts' })).content).toContain('a + b');
    const reply = agent.state().messages.at(-1);
    expect(reply?.role).toBe('assistant');
    await agent.rewind(reply?.clientMessageId ?? reply?.id ?? '');
    expect(agent.state().turnError).toBeNull();
    expect(agent.state().messages).toHaveLength(before);
    expect((await api.readCodeFile(SAMPLE_PROJECT_ID, { path: 'src/math.ts' })).content).toContain('a - b');
    expect(onFilesChanged).toHaveBeenCalledWith(expect.arrayContaining(['src/math.ts']));
    // The server's transcript agrees: the rewound turn is gone there too.
    const session = agent.state().session;
    const history = await api.listCodeSessionMessages(session?.id ?? '', { limit: 100 });
    expect(history.data).toHaveLength(before);
  }, 30_000);

  it('Stop ends the turn without an error', async () => {
    const { agent } = setup();
    await agent.start();
    const sending = agent.send('fix the failing test');
    await partWhere(agent, (part): part is AgentPart => part.type === 'plan');
    agent.stop();
    await sending;
    expect(agent.state()).toMatchObject({ running: false, turnError: null });
  }, 30_000);

  it('switching the mode updates the session', async () => {
    const { agent } = setup();
    await agent.start();
    await agent.setMode('plan');
    expect(agent.state().session?.permissionMode).toBe('plan');
  });
});
