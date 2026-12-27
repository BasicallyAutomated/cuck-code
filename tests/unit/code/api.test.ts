/**
 * The coding workspace's mock backend: projects, files with etags, search, git, terminals, test runs, the
 * language-server proxy, and the mock coding agent's scenarios end to end (plan → read → edit → permission → run
 * tests → pass; per-hunk decisions; a denied permission; a test that keeps failing; client-hosted tool requests).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { code: { enabled: true } }),
);
import type {
  AgentPart,
  ApiEvent,
  FileEditPart,
  Message,
  MessagePart,
  PermissionRequestPart,
  StreamLifecycleEvent,
  StreamOutcome,
} from '../../../src/api/contract/index.ts';
import type { StreamStartParams } from '../../../src/api/protocol.ts';
import { SAMPLE_PROJECT_ID, SAMPLE_SESSION_ID } from '../../../src/mocks/code.mock.ts';
import { backend, ctx, disposeMockBackends, failure } from '../api/mock-harness.ts';
import { formatVersion, TOOL_PROTOCOL_VERSION } from '../../../packages/tool-host/src/protocol/version.ts';

afterEach(() => {
  disposeMockBackends();
});

let counter = 0;
function send(sessionId: string, content: string): StreamStartParams {
  counter += 1;
  return {
    kind: 'code',
    sessionId,
    streamId: `s${String(counter)}`,
    request: { clientMessageId: `u${String(counter)}`, assistantClientMessageId: `a${String(counter)}`, content },
  };
}

/** Plays a turn, answering what the agent waits for with `answer`. */
async function turn(
  api: ReturnType<typeof backend>,
  sessionId: string,
  content: string,
  answer: (part: AgentPart, api: ReturnType<typeof backend>) => Promise<unknown> | undefined = () => undefined,
): Promise<{ outcome: StreamOutcome; parts: MessagePart[]; events: StreamLifecycleEvent[] }> {
  const parts: MessagePart[] = [];
  const events: StreamLifecycleEvent[] = [];
  const outcome = await api.startStream(send(sessionId, content), {
    ...ctx(),
    onEvent: (event) => {
      events.push(event);
      if (event.type !== 'message.part') return;
      parts[event.index] = event.part;
      const part = event.part;
      if (
        (part.type === 'permission_request' && part.status === 'pending') ||
        (part.type === 'file_edit' &&
          part.status === 'pending' &&
          part.hunks.every((hunk) => hunk.decision === 'pending'))
      ) {
        // Answer after the stream registered its waiter.
        setTimeout(() => void answer(part, api), 0);
      }
    },
  });
  return { outcome, parts, events };
}

const allow =
  (decision: 'allow_once' | 'allow_session' | 'deny') => (part: AgentPart, api: ReturnType<typeof backend>) =>
    part.type === 'permission_request'
      ? api.respondCodePermission(SAMPLE_SESSION_ID, part.id, { decision }, ctx())
      : part.type === 'file_edit'
        ? api.decideCodeEdit(SAMPLE_SESSION_ID, part.id, { decision: 'accept' }, ctx())
        : undefined;

const kinds = (parts: readonly MessagePart[]) => parts.map((part) => part.type);

describe('code workspace (MockBackend)', () => {
  it('lists, opens and creates projects', async () => {
    const api = backend();
    const page = await api.listCodeProjects({ limit: 10 }, ctx());
    expect(page.data.map((project) => project.id)).toEqual([SAMPLE_PROJECT_ID]);
    const opened = await api.getCodeProject(SAMPLE_PROJECT_ID, ctx());
    expect(opened.lastOpenedAt).not.toBeNull();
    const created = await api.createCodeProject({ name: 'Blank', source: { kind: 'empty' } }, ctx());
    expect((await api.listCodeTree(created.id, {}, ctx())).entries).toEqual([]);
    expect(await failure(api.getCodeProject('nope', ctx()))).toMatchObject({ code: 'not_found' });
  });

  it('serves a lazy file tree with git decorations, files with etags, writes and conflicts', async () => {
    const api = backend();
    const root = await api.listCodeTree(SAMPLE_PROJECT_ID, {}, ctx());
    expect(root.entries.map((entry) => entry.path)).toEqual([
      'src',
      '.gitignore',
      'README.md',
      'package.json',
      'tsconfig.json',
    ]);
    const file = await api.readCodeFile(SAMPLE_PROJECT_ID, { path: 'src/math.ts' }, ctx());
    expect(file).toMatchObject({ language: 'typescript', lineEnding: 'lf', binary: false });
    expect(file.etag).toMatch(/^sha256:/);
    const written = await api.writeCodeFile(
      SAMPLE_PROJECT_ID,
      { path: 'src/math.ts', content: `${file.content}// note\n`, baseEtag: file.etag },
      ctx(),
    );
    expect(written.etag).not.toBe(file.etag);
    expect(
      await failure(
        api.writeCodeFile(SAMPLE_PROJECT_ID, { path: 'src/math.ts', content: 'x', baseEtag: file.etag }, ctx()),
      ),
    ).toMatchObject({ code: 'conflict' });
    expect(await failure(api.readCodeFile(SAMPLE_PROJECT_ID, { path: '../etc/passwd' }, ctx()))).toMatchObject({
      code: 'forbidden',
    });
    const src = await api.listCodeTree(SAMPLE_PROJECT_ID, { path: 'src' }, ctx());
    expect(src.entries.find((entry) => entry.path === 'src/math.ts')?.git).toBe('modified');
    expect((await api.listCodeTree(SAMPLE_PROJECT_ID, {}, ctx())).entries[0]).toMatchObject({
      path: 'src',
      git: 'modified',
    });
    const found = await api.searchCode(SAMPLE_PROJECT_ID, { q: 'formatDuration' }, ctx());
    expect(found.matches.map((match) => match.path)).toContain('src/format.ts');
    // Go to file: the characters in order, any case.
    const files = await api.listCodeFiles(SAMPLE_PROJECT_ID, { q: 'MTS' }, ctx());
    expect(files.paths).toContain('src/math.ts');
    expect(files.paths).not.toContain('package.json');
    expect((await api.listCodeFiles(SAMPLE_PROJECT_ID, { limit: 1 }, ctx())).truncated).toBe(true);
  });

  it('git: status, diff, commit, log (paged), branches', async () => {
    const api = backend();
    expect((await api.getCodeGitStatus(SAMPLE_PROJECT_ID, ctx())).clean).toBe(true);
    const file = await api.readCodeFile(SAMPLE_PROJECT_ID, { path: 'README.md' }, ctx());
    await api.writeCodeFile(SAMPLE_PROJECT_ID, { path: 'README.md', content: 'Changed\n', baseEtag: file.etag }, ctx());
    expect((await api.getCodeGitDiff(SAMPLE_PROJECT_ID, {}, ctx())).files.map((entry) => entry.path)).toEqual([
      'README.md',
    ]);
    const commit = await api.commitCode(SAMPLE_PROJECT_ID, { message: 'Update readme' }, ctx());
    expect(commit.commit.subject).toBe('Update readme');
    const log = await api.listCodeCommits(SAMPLE_PROJECT_ID, { limit: 1 }, ctx());
    expect(log.data.map((entry) => entry.subject)).toEqual(['Update readme']);
    expect(log.prevCursor).not.toBeNull();
    await api.createCodeBranch(SAMPLE_PROJECT_ID, { name: 'feature/x', switch: true }, ctx());
    expect((await api.listCodeBranches(SAMPLE_PROJECT_ID, ctx())).current).toBe('feature/x');
    expect(await failure(api.createCodeBranch(SAMPLE_PROJECT_ID, { name: '--force' }, ctx()))).toMatchObject({
      code: 'validation',
    });
  });

  it('terminals stream output over realtime and take input as actions', async () => {
    const events: ApiEvent[] = [];
    const api = backend({ events: (event) => events.push(event) });
    api.setRealtime(true);
    await vi.waitFor(() => {
      expect(events).toContainEqual({ type: 'realtime.status', status: 'open' });
    });
    const terminal = await api.openCodeTerminal(SAMPLE_PROJECT_ID, { cols: 80, rows: 24 }, ctx());
    api.sendRealtime({
      type: 'code.terminal.input',
      projectId: SAMPLE_PROJECT_ID,
      terminalId: terminal.id,
      data: 'echo hi\r',
    });
    await vi.waitFor(() => {
      const text = events
        .flatMap((event) =>
          event.type === 'code.terminal.output' && event.terminalId === terminal.id ? [event.data] : [],
        )
        .join('');
      expect(text).toContain('hi\r\n');
    });
    // Each chunk starts where the one before ended (the prompt may have come before the live feed began).
    type Output = Extract<ApiEvent, { type: 'code.terminal.output' }>;
    const outputs = (from: number): Output[] =>
      events.slice(from).filter((event): event is Output => event.type === 'code.terminal.output');
    const contiguous = (chunks: readonly Output[]): void => {
      chunks.forEach((event, index) => {
        const previous = chunks[index - 1];
        if (previous !== undefined) expect(event.offset).toBe(previous.offset + previous.data.length);
      });
    };
    contiguous(outputs(0));
    // An attach from 0 replays the terminal from its first character, the command's output included.
    const before = events.length;
    api.sendRealtime({
      type: 'code.terminal.attach',
      projectId: SAMPLE_PROJECT_ID,
      terminalId: terminal.id,
      fromOffset: 0,
    });
    await vi.waitFor(() => {
      expect(
        outputs(before)
          .map((event) => event.data)
          .join(''),
      ).toContain('hi\r\n');
    });
    expect(outputs(before)[0]?.offset).toBe(0);
    contiguous(outputs(before));
    const closed = await api.closeCodeTerminal(SAMPLE_PROJECT_ID, terminal.id, ctx());
    expect(closed.status).toBe('exited');
  });

  it('test runs report structured results; the language-server proxy answers', async () => {
    const events: ApiEvent[] = [];
    const api = backend({ events: (event) => events.push(event) });
    api.setRealtime(true);
    const run = await api.startCodeTestRun(SAMPLE_PROJECT_ID, {}, ctx());
    expect(run.status).toBe('running');
    await vi.waitFor(async () => {
      expect((await api.getCodeTestRun(SAMPLE_PROJECT_ID, run.id, ctx())).status).toBe('failed');
    });
    const done = await api.getCodeTestRun(SAMPLE_PROJECT_ID, run.id, ctx());
    expect(done.summary).toMatchObject({ total: 4, failed: 1, passed: 3 });
    expect((await api.getCodeDiagnostics(SAMPLE_PROJECT_ID, {}, ctx())).diagnostics).toHaveLength(1);
    await vi.waitFor(() => {
      expect(events).toContainEqual({ type: 'realtime.status', status: 'open' });
    });
    api.sendRealtime({
      type: 'code.lsp.request',
      requestId: 'r1',
      projectId: SAMPLE_PROJECT_ID,
      method: 'hover',
      path: 'src/math.ts',
      position: { line: 1, character: 18 },
    });
    await vi.waitFor(() => {
      expect(events.find((event) => event.type === 'code.lsp.response')).toMatchObject({ result: { kind: 'hover' } });
    });
  });
});

describe('the mock coding agent', () => {
  it('"fix the failing test": plan → read → checkpoint → edit (accepted) → permission → tests pass → summary', async () => {
    const api = backend();
    const { outcome, parts } = await turn(api, SAMPLE_SESSION_ID, 'Fix the failing test', allow('allow_once'));
    expect(outcome.kind).toBe('completed');
    // Its words where it said them, between its parts (src/api/contract/stream.ts).
    expect(kinds(parts)).toEqual([
      'text',
      'plan',
      'tool_call',
      'tool_result',
      'tool_call',
      'tool_result',
      'text',
      'checkpoint',
      'file_edit',
      'permission_request',
      'command',
      'test_run',
      'text',
    ]);
    const final = outcome.kind === 'completed' ? (outcome.message.parts ?? []) : [];
    expect(final.find((part) => part.type === 'file_edit')).toMatchObject({ status: 'applied', path: 'src/math.ts' });
    expect(final.find((part) => part.type === 'permission_request')).toMatchObject({
      status: 'allowed',
      target: 'pnpm test',
    });
    expect(final.find((part) => part.type === 'command')).toMatchObject({ status: 'succeeded', exitCode: 0 });
    expect(final.find((part) => part.type === 'test_run')).toMatchObject({
      status: 'passed',
      summary: { failed: 0, total: 4 },
    });
    expect(final.find((part) => part.type === 'plan')).toMatchObject({
      todos: [{ status: 'completed' }, { status: 'completed' }, { status: 'completed' }],
    });
    expect(outcome.kind === 'completed' && outcome.message.content).toContain('All tests pass');
    expect((await api.readCodeFile(SAMPLE_PROJECT_ID, { path: 'src/math.ts' }, ctx())).content).toContain(
      'return a + b;',
    );
    const history = await api.listCodeSessionMessages(SAMPLE_SESSION_ID, { limit: 10 }, ctx());
    expect(history.data.map((message: Message) => message.role)).toEqual(['assistant', 'user', 'assistant']);
  });

  it('rejecting every hunk leaves the file alone; restoring a checkpoint undoes an applied edit', async () => {
    const api = backend();
    const rejected = await turn(api, SAMPLE_SESSION_ID, 'fix the failing test', (part, client) =>
      part.type === 'file_edit'
        ? client.decideCodeEdit(
            SAMPLE_SESSION_ID,
            part.id,
            { hunks: part.hunks.map((hunk) => ({ index: hunk.index, decision: 'rejected' })) },
            ctx(),
          )
        : undefined,
    );
    expect(rejected.parts.find((part) => part.type === 'file_edit')).toMatchObject({ status: 'rejected' });
    expect((await api.readCodeFile(SAMPLE_PROJECT_ID, { path: 'src/math.ts' }, ctx())).content).toContain(
      'return a - b;',
    );

    const session = await api.startCodeSession(
      SAMPLE_PROJECT_ID,
      { toolHost: 'server', permissionMode: 'acceptEdits' },
      ctx(),
    );
    const accepted = await turn(api, session.id, 'add a multiply function');
    expect(accepted.outcome.kind).toBe('completed');
    const edits = accepted.parts.filter((part): part is FileEditPart => part.type === 'file_edit');
    expect(edits.map((edit) => edit.status)).toEqual(['applied', 'applied', 'applied']);
    const checkpoint = accepted.parts.find((part) => part.type === 'checkpoint');
    if (checkpoint?.type !== 'checkpoint') throw new Error('no checkpoint');
    const restored = await api.actOnCodePart(
      session.id,
      { kind: 'restore', checkpointId: checkpoint.checkpointId },
      ctx(),
    );
    expect(restored).toMatchObject({
      restored: expect.arrayContaining(['src/math.ts', 'src/math.test.ts']) as unknown,
    });
    expect((await api.readCodeFile(SAMPLE_PROJECT_ID, { path: 'src/math.ts' }, ctx())).content).not.toContain(
      'multiply',
    );
  });

  it('a denied permission: the agent stops without running anything', async () => {
    const api = backend();
    const { outcome, parts } = await turn(api, SAMPLE_SESSION_ID, 'install the dependencies', allow('deny'));
    expect(kinds(parts)).toEqual(['text', 'permission_request', 'text']);
    expect(parts[1]).toMatchObject({ status: 'denied', decision: 'deny', target: 'pnpm install', action: 'execute' });
    expect(outcome.kind === 'completed' && outcome.message.content).toContain("won't install");
  });

  it('allow for the session: the next matching command runs without asking', async () => {
    const api = backend();
    const first = await turn(api, SAMPLE_SESSION_ID, 'install the dependencies', allow('allow_session'));
    expect(kinds(first.parts)).toEqual(['text', 'permission_request', 'command', 'text']);
    expect((await api.getCodeSession(SAMPLE_SESSION_ID, ctx())).rules.commands).toEqual(['pnpm install:*']);
    const second = await turn(api, SAMPLE_SESSION_ID, 'install the dependencies again');
    expect(kinds(second.parts)).toEqual(['text', 'command', 'text']);
  });

  it('a test that keeps failing: two attempts, then the agent stops and asks', async () => {
    const api = backend();
    const session = await api.startCodeSession(
      SAMPLE_PROJECT_ID,
      { toolHost: 'server', permissionMode: 'acceptEdits' },
      ctx(),
    );
    const { outcome, parts } = await turn(api, session.id, 'support hours in formatDuration', (part, client) =>
      part.type === 'permission_request'
        ? client.respondCodePermission(session.id, part.id, { decision: 'allow_session' }, ctx())
        : undefined,
    );
    const runs = parts.filter((part) => part.type === 'test_run');
    expect(runs.map((run) => run.status)).toEqual(['failed', 'failed']);
    expect(runs[0]).toMatchObject({
      failures: expect.arrayContaining([
        expect.objectContaining({ fullName: 'formatDuration › formats hours', path: 'src/format.test.ts' }),
      ]) as unknown,
    });
    expect(outcome.kind === 'completed' && outcome.message.content).toMatch(/tried twice.*\?/s);
  });

  it('explains a file without changing anything; plan mode stops before edits', async () => {
    const api = backend();
    const explained = await turn(api, SAMPLE_SESSION_ID, 'explain src/format.ts');
    expect(kinds(explained.parts)).toEqual(['tool_call', 'tool_result', 'text']);
    expect(explained.outcome.kind === 'completed' && explained.outcome.message.content).toContain('formatDuration');
    const plan = await api.startCodeSession(SAMPLE_PROJECT_ID, { toolHost: 'server', permissionMode: 'plan' }, ctx());
    const planned = await turn(api, plan.id, 'fix the failing test');
    expect(kinds(planned.parts)).not.toContain('file_edit');
    expect(planned.outcome.kind === 'completed' && planned.outcome.message.content).toContain('Plan mode');
    expect(
      await failure(api.startCodeSession(SAMPLE_PROJECT_ID, { toolHost: 'server', permissionMode: 'bypass' }, ctx())),
    ).toMatchObject({
      code: 'forbidden',
    });
  });

  it('client-hosted sessions send tool requests and continue with the posted results', async () => {
    const api = backend();
    const session = await api.startCodeSession(SAMPLE_PROJECT_ID, { toolHost: 'client' }, ctx());
    const outcome = await api.startStream(send(session.id, 'explain src/math.ts'), {
      ...ctx(),
      onEvent: (event) => {
        if (event.type !== 'tool.request') return;
        expect(event.call).toMatchObject({
          tool: 'fs.read',
          input: { path: 'src/math.ts' },
          protocol: formatVersion(TOOL_PROTOCOL_VERSION),
        });
        setTimeout(() => {
          void api.submitCodeToolResult(
            session.id,
            { callId: event.call.id, result: { ok: true, output: { content: 'x', totalLines: 12, etag: 'sha256:0' } } },
            ctx(),
          );
        }, 0);
      },
    });
    expect(outcome.kind === 'completed' && outcome.message.parts?.[1]).toMatchObject({
      type: 'tool_result',
      output: 'src/math.ts · 12 lines',
    });
    expect(
      await failure(
        api.submitCodeToolResult(
          session.id,
          { callId: 'gone', result: { ok: false, error: { code: 'cancelled', message: '' } } },
          ctx(),
        ),
      ),
    ).toMatchObject({
      code: 'conflict',
    });
  });

  it('stopping mid-turn ends the reply as stopped and drops pending prompts', async () => {
    const api = backend();
    const params = send(SAMPLE_SESSION_ID, 'install the dependencies');
    let request: PermissionRequestPart | undefined;
    const done = api.startStream(params, {
      ...ctx(),
      onEvent: (event) => {
        if (event.type === 'message.part' && event.part.type === 'permission_request') request = event.part;
      },
    });
    await vi.waitFor(() => {
      expect(request).toBeDefined();
    });
    await api.cancelStream(params.streamId, ctx());
    expect((await done).kind).toBe('stopped');
    expect(
      await failure(api.respondCodePermission(SAMPLE_SESSION_ID, request?.id ?? '', { decision: 'allow_once' }, ctx())),
    ).toMatchObject({
      code: 'conflict',
    });
  });
});
