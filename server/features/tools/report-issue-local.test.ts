/**
 * `report_issue` (2026-12-03) in LOCAL mode: the app's own agent is offered it and runs it with no card in Plan
 * and in Ask, its system prompt says when to call it, the report lands in the coordination room (the app's room, a
 * `need`), and a Claude Code run is lent it pre-allowed (`--allowedTools`) and ALWAYS LOADED (agents-dont-know-report-issue,
 * 2026-12-15: deferred behind Claude Code's tool search, its schema was never in front of the model), with its prompt
 * naming it as that run sees it (`mcp__app__report_issue`), when to call it, and that it is the whole report.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CODE_PROFILE,
  createRuntime,
  inProcessToolHost,
  type ActionRequest,
  type Mode,
  type RuntimeEvent,
} from '@cuckcode/agent-runtime';
import { createCapabilityGapsToolSet, REPORT_ISSUE, REPORT_ISSUE_NOTE } from '@cuckcode/agent-runtime/tools';
import { done, fakePorts, manualClock, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { RoomView } from '../../../src/api/contract/index.ts';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { ToolsBridge } from '../engines/tools-bridge.ts';
import { LOCAL_MODULES } from '../index.ts';
import { lendable, lendTools, lentToolsPrompt } from '../sessions/engine-run-tools.ts';
import { issueReportSink } from './issue-reports.ts';

const TOKEN = 'local-report-issue-token-0123456789abcdef01234';

describe('report_issue (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId = '';
  const call = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-report-issue-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Issues', source: { kind: 'empty' } }))
      .id;
  }, 60_000);
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function setup() {
    const principal = await localPrincipal(t.handle.db, t.now());
    const gaps = { report: () => Promise.resolve({ recorded: true, repeat: false } as const) };
    const model = scriptedModel([
      [
        {
          type: 'tool_use',
          id: 'r1',
          name: REPORT_ISSUE,
          input: { what: 'run_tests hung for ten minutes with no output', area: 'run_tests', severity: 'high' },
        },
        done('tool_use'),
      ],
      [{ type: 'text.delta', text: 'Reported; carrying on.' }, done('end_turn')],
    ]);
    const ports = fakePorts({
      model,
      toolHost: inProcessToolHost(createMemoryToolHost({ files: {} })),
      clock: manualClock(1_000),
    });
    const runtime = createRuntime(
      ports,
      { ...CODE_PROFILE, toolFolders: [], maxStepsPerTurn: 4 },
      {
        jsonSchemaOf: () => ({ type: 'object' }),
        extraToolSets: [createCapabilityGapsToolSet(gaps, issueReportSink(t.built.services, principal))],
      },
    );
    return { runtime, ports, model };
  }

  for (const mode of ['plan', 'ask'] as const satisfies readonly Mode[]) {
    it(`is offered and runs with no card in ${mode} mode, the prompt says when, and the room has it`, async () => {
      const { runtime, model } = await setup();
      const asked: ActionRequest[] = [];
      const events: RuntimeEvent[] = [];
      const io = {
        emit: (event: RuntimeEvent) => events.push(event),
        askPerson: (request: ActionRequest) => {
          asked.push(request);
          return Promise.resolve('deny' as const);
        },
      };
      const session = await runtime.createSession({
        projectId,
        title: `Issue ${mode}`,
        mode,
        ceiling: { max: 'auto', reason: 'machine' },
      });
      const turn = await runtime.runTurn(session.id, 'Run the tests', io, new AbortController().signal);

      expect(model.requests[0]?.tools.map((tool) => tool.name)).toContain(REPORT_ISSUE);
      expect(model.requests[0]?.system).toContain(REPORT_ISSUE_NOTE);
      expect(asked).toEqual([]);
      const step = turn.steps.find((each) => each.kind === 'tool');
      expect(step?.kind === 'tool' && step.outcome).toMatchObject({
        ok: true,
        value: { recorded: true, where: 'the org room' },
      });
      const room = await call<RoomView>('GET', `/v1/code/projects/${projectId}/room?scope=org`);
      const post = room.posts.find(
        (each) => each.text.includes(`run_tests hung`) && each.author.sessionId === session.id,
      );
      expect(post).toMatchObject({ kind: 'need' });
      expect(post?.text).toContain('Issue report (high) in run_tests');
    });
  }

  it('is lent to a Claude Code run pre-allowed and always loaded, its appended prompt naming it and when', async () => {
    const { runtime, ports } = await setup();
    const session = await runtime.createSession({
      projectId,
      title: 'Claude run',
      mode: 'plan',
      ceiling: { max: 'auto', reason: 'machine' },
    });
    const offered = runtime.offeredTools();
    const lent = lendTools(
      { ports, session, turnId: 'run1', task: 'x', offered, emit: () => undefined, ask: null },
      lendable(offered, new Set()),
    );
    const bridge = await ToolsBridge.open(lent.tools, () => true);
    try {
      expect(bridge.allowedNames).toContain(`mcp__app__${REPORT_ISSUE}`);
      expect(bridge.readOnlyNames).toContain(`mcp__app__${REPORT_ISSUE}`);
      // Claude Code (2.1.318) keeps a tool whose listing has `_meta["anthropic/alwaysLoad"]: true` out of tool search.
      const response = await fetch(bridge.url, {
        method: 'POST',
        headers: { authorization: `Bearer ${bridge.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      const listed = ((await response.json()) as { result: { tools: { name: string; _meta?: unknown }[] } }).result
        .tools;
      expect(listed.find((tool) => tool.name === REPORT_ISSUE)?._meta).toEqual({ 'anthropic/alwaysLoad': true });
      // Negative control: the other lent tools stay deferred (the prompt is not filled with every schema).
      expect(listed.filter((tool) => tool._meta !== undefined).map((tool) => tool.name)).toEqual([REPORT_ISSUE]);
      // The run's prompt names it as the run sees it, says when, and that it replaces messaging another chat.
      const prompt = lentToolsPrompt(bridge.toolNames, 'mcp__app__') ?? '';
      expect(prompt).toContain(`mcp__app__${REPORT_ISSUE}`);
      expect(prompt).toMatch(/fails.*hangs.*wrong.*refus/s);
      expect(prompt).toMatch(/send_message/);
      // Another harness (no prefix) is told the bare name, and the app's own agent its own note.
      expect(lentToolsPrompt(bridge.toolNames)).toContain(` ${REPORT_ISSUE} `);
      expect(REPORT_ISSUE_NOTE).toContain(REPORT_ISSUE);
    } finally {
      lent.uninstall();
      await bridge.close();
    }
  });
});
