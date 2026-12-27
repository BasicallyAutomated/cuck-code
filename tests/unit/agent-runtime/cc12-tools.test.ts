/**
 * The git, lanes, tests and agents tool folders (A2.20–A2.23): each registers only when its host extension is
 * attached (no service, no tool, like memory without a MemoryPort); the inputs are validated; each tool calls its
 * port with the session's ids; refusals come back as `ok: false`, never as an empty answer.
 */
import { describe, expect, it } from 'vitest';
import {
  AGENTS,
  attachHostExtension,
  createCatalogue,
  GIT_CONTEXT,
  LANES,
  TESTS,
  type AnyAgentTool,
} from '@cuckcode/agent-runtime/tools';
import type { GitPort } from '@cuckcode/agent-runtime/ports';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { AgentSession } from '@cuckcode/agent-runtime';

const SESSION: AgentSession = {
  id: 'sess-1',
  projectId: 'proj-1',
  profile: 'code',
  mode: 'acceptEdits',
  parentId: null,
  subagent: null,
  title: 't',
  status: 'running',
  ledger: { kind: 'session', projectId: 'proj-1', sessionId: 'sess-1' },
  createdAt: 0,
  updatedAt: 0,
};

const context = (ports: ReturnType<typeof fakePorts>) => ({
  session: SESSION,
  ports,
  ledger: SESSION.ledger,
  signal: new AbortController().signal,
  emitPart: () => undefined,
});

async function run(tool: AnyAgentTool | undefined, ports: ReturnType<typeof fakePorts>, input: unknown) {
  if (tool === undefined) throw new Error('no such tool');
  const parsed = await tool.input['~standard'].validate(input);
  if (!('value' in parsed)) return { invalid: parsed.issues[0]?.message };
  return tool.execute(context(ports), parsed.value);
}

describe('the CC12 tool folders', () => {
  it('registers nothing without the host extensions', () => {
    const catalogue = createCatalogue({ ports: fakePorts({ model: scriptedModel([]) }), jsonSchemaOf: () => ({}) });
    for (const name of ['list_lanes', 'run_tests', 'get_test_job', 'list_agents', 'send_message', 'commit_changes']) {
      expect(catalogue.get(name)).toBeUndefined();
    }
  });

  it('list_lanes, run_tests, get_test_job, list_agents and send_message call their ports with the session', async () => {
    const calls: string[] = [];
    const ports = fakePorts({ model: scriptedModel([]) });
    attachHostExtension(ports, LANES, {
      list: (projectId) => {
        calls.push(`lanes ${projectId}`);
        return Promise.resolve([
          {
            id: 'l1',
            title: 'a',
            branch: 'lane/a',
            base: 'main',
            status: 'active',
            ahead: 1,
            behind: 0,
            claims: [],
            overlaps: [],
            testState: null,
            mergeReady: false,
            workers: [],
          },
          {
            id: 'l2',
            title: 'b',
            branch: 'lane/b',
            base: 'main',
            status: 'merged',
            ahead: 0,
            behind: 0,
            claims: [],
            overlaps: [],
            testState: 'passed',
            mergeReady: false,
            workers: [],
          },
        ]);
      },
    });
    const job = {
      id: 'job-1',
      status: 'queued',
      snapshot: 'abc',
      stale: false,
      cached: false,
      summary: null,
      // The files a targeted run picked: a run that picked none (every test) never answers "targeted"
      // (issue 2026-12-11; ./working-policy.test.ts).
      files: ['src/a.test.ts'],
      waitingFor: null,
      output: null,
    };
    attachHostExtension(ports, TESTS, {
      start: (sessionId, options) => {
        calls.push(`start ${sessionId} ${String(options.targeted)}`);
        return Promise.resolve({ ok: true, job });
      },
      get: (sessionId, jobId) => Promise.resolve(jobId === 'job-1' && sessionId === 'sess-1' ? job : null),
    });
    attachHostExtension(ports, AGENTS, {
      list: () => Promise.resolve({ agents: [], withheld: [] }),
      send: (sessionId, to, text) =>
        Promise.resolve(
          to === 'nobody'
            ? { ok: false, reason: `no agent named ${to}` }
            : {
                ok: true,
                messageId: `${sessionId}:${text}`,
                delivery: 'next_turn',
                to: { name: to, sessionId: 'sess-2', title: 'Peer', projectName: 'Other' },
                note: 'it waits for its next turn',
              },
        ),
    });
    const catalogue = createCatalogue({ ports, jsonSchemaOf: () => ({}) });

    expect(await run(catalogue.get('list_lanes'), ports, {})).toMatchObject({ ok: true, value: [{ id: 'l1' }] });
    expect(await run(catalogue.get('list_lanes'), ports, { includeClosed: true })).toMatchObject({
      value: [{}, { id: 'l2' }],
    });
    // A4g.14: the answer also says why this selection ran (the step, the project's policy, an override).
    expect(await run(catalogue.get('run_tests'), ports, {})).toEqual({
      ok: true,
      value: {
        ...job,
        selection: expect.objectContaining({ step: 'change', targeted: true, overridden: false }) as unknown,
      },
    });
    expect(await run(catalogue.get('run_tests'), ports, { targeted: false })).toEqual({
      ok: true,
      value: { ...job, selection: expect.objectContaining({ targeted: false, overridden: true }) as unknown },
    });
    expect(await run(catalogue.get('get_test_job'), ports, { jobId: 'job-1' })).toEqual({ ok: true, value: job });
    expect(await run(catalogue.get('get_test_job'), ports, { jobId: 'job-2' })).toMatchObject({
      ok: false,
      reason: 'gap',
    });
    expect(await run(catalogue.get('send_message'), ports, { to: 'peer', text: 'hi' })).toEqual({
      ok: true,
      value: {
        messageId: 'sess-1:hi',
        delivery: 'next_turn',
        to: { name: 'peer', sessionId: 'sess-2', title: 'Peer', projectName: 'Other' },
        note: 'it waits for its next turn',
      },
    });
    expect(await run(catalogue.get('send_message'), ports, { to: 'nobody', text: 'hi' })).toMatchObject({
      ok: false,
      reason: 'refused',
    });
    expect(await run(catalogue.get('send_message'), ports, { to: 'peer' })).toEqual({ invalid: 'text is required' });
    expect(await run(catalogue.get('list_agents'), ports, {})).toEqual({
      ok: true,
      value: { agents: [], withheld: [] },
    });
    expect(calls).toEqual(['lanes proj-1', 'lanes proj-1', 'start sess-1 true', 'start sess-1 false']);
    expect(catalogue.get('run_tests')).toMatchObject({ readOnly: false, effect: 'execute' });
    expect(catalogue.get('get_test_job')).toMatchObject({ readOnly: true });
  });

  it('commit_changes commits in the session’s tree with its provenance, and reports a refusal', async () => {
    const commits: unknown[] = [];
    const git: GitPort = {
      addWorktree: () => Promise.reject(new Error('unused')),
      removeWorktree: () => Promise.resolve(),
      listWorktrees: () => Promise.resolve([]),
      aheadBehind: () => Promise.resolve({ ahead: 0, behind: 0 }),
      commit: (request) => {
        commits.push(request);
        return request.message.startsWith('feat')
          ? Promise.resolve({ sha: 'f00' })
          : Promise.reject(new Error('the first line is a Conventional Commit'));
      },
    };
    const ports = fakePorts({ model: scriptedModel([]), git });
    attachHostExtension(ports, GIT_CONTEXT, {
      worktreeFor: () => Promise.resolve('/trees/lane-a'),
      provenanceFor: (sessionId) => Promise.resolve({ 'Cuck-Session': sessionId }),
    });
    const catalogue = createCatalogue({ ports, jsonSchemaOf: () => ({}) });
    expect(await run(catalogue.get('commit_changes'), ports, { message: 'feat: x', paths: ['a.ts'] })).toEqual({
      ok: true,
      value: { sha: 'f00' },
    });
    expect(commits[0]).toEqual({
      worktree: '/trees/lane-a',
      message: 'feat: x',
      paths: ['a.ts'],
      trailers: { 'Cuck-Session': 'sess-1' },
    });
    expect(await run(catalogue.get('commit_changes'), ports, { message: 'did it' })).toMatchObject({
      ok: false,
      message: 'the first line is a Conventional Commit',
    });
    expect(catalogue.get('commit_changes')).toMatchObject({ readOnly: false, effect: 'vcs' });
  });
});
