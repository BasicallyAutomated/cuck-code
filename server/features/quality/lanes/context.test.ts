/**
 * Lane CONTEXT's server wiring (A5.47; SQLite, local mode): a person's sessions get the real context port (not the
 * runtime's no-op stub), and the recitation trailer reads what the PREVIOUS turn of the session left open, from the
 * session store as the session's person, when this turn has written none (never an older turn's list).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelMessage, Turn } from '@cuckcode/agent-runtime';
import { MASK_STUB_PREFIX } from '@cuckcode/agent-runtime';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { localPrincipal } from '../../auth/local.ts';
import { LOCAL_MODULES } from '../../index.ts';
import { ownerOf } from '../../sessions/service.ts';
import { pgSessionStore } from '../../sessions/store.ts';
import { qualityHooksFor } from '../wiring.ts';
import { contextQuality, earlierListOf } from './context.ts';

const TOKEN = randomBytes(24).toString('hex');

describe('lane CONTEXT’s wiring (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-quality-context-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
    const response = await t.request('POST', '/v1/code/projects', {
      token: TOKEN,
      body: { name: 'C', source: { kind: 'empty' } },
    });
    projectId = response.json<{ id: string }>().id;
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('recites the previous turn’s open items (only that turn’s), and masks through the session’s bundle', async () => {
    const services = t.built.services;
    const principal = await localPrincipal(services.db, new Date());
    const store = pgSessionStore({ services, owner: ownerOf(principal), newId: randomUUID });
    const session = await store.createSession({
      projectId,
      profile: 'code',
      mode: 'ask',
      title: 'ctx',
      parentId: null,
      subagent: null,
    });
    const earlier: Turn = {
      id: randomUUID(),
      sessionId: session.id,
      status: 'done',
      input: 'plan the fix',
      startedAt: 1,
      endedAt: 2,
      error: null,
      steps: [
        {
          kind: 'tool',
          index: 0,
          decision: 'mode',
          durationMs: 1,
          call: { id: 'c1', name: 'todo_write', input: {} },
          outcome: {
            ok: true,
            value: {
              todos: [
                { id: 'a', content: 'write the repro', status: 'completed' },
                { id: 'b', content: 'patch the lexer', status: 'in_progress' },
              ],
            },
          },
        },
      ],
    };
    await store.saveTurn(earlier);

    const port = contextQuality(services, principal).context;
    expect(port).toBeDefined();
    const modelStep = {
      kind: 'model' as const,
      index: 0,
      text: 'looking',
      toolCalls: [],
      stopReason: 'tool_use' as const,
      modelId: null,
      tier: null,
    };
    const ask = (startedAt: number, steps: Turn['steps']) =>
      port?.trailer({ session, steps, startedAt, now: startedAt, signal: new AbortController().signal });
    const trailer = await ask(10, [modelStep]);
    expect(trailer).toContain('Left open last turn (not necessarily this request): patch the lexer');
    expect(trailer).not.toContain('Working on');
    expect(trailer).toContain(`model call 2 of ${String(CODE_PROFILE.maxStepsPerTurn)}`);
    // The turn's first call: the earlier list alone makes no trailer.
    expect(await ask(11, [])).toBeNull();
    // The person closed the session's plan after that turn started (2026-11-29): its list goes with it.
    // Negative control: a plan that ended before that turn takes nothing.
    const withPlan = (endedAt: number | null) =>
      port?.trailer({
        session,
        steps: [modelStep],
        startedAt: 12,
        now: 12,
        signal: new AbortController().signal,
        planState: () => Promise.resolve({ open: false, endedAt }),
      });
    expect(await withPlan(5)).not.toContain('patch the lexer');
    expect(await withPlan(0)).toContain('Left open last turn (not necessarily this request): patch the lexer');
    expect(await withPlan(null)).toContain('patch the lexer');

    // An unrelated turn in between: its successor recites nothing of the old list (only the previous turn counts).
    await store.saveTurn({
      id: randomUUID(),
      sessionId: session.id,
      status: 'done',
      input: 'what does this regex do?',
      startedAt: 20,
      endedAt: 21,
      error: null,
      steps: [modelStep],
    });
    const later = await ask(30, [modelStep]);
    expect(later).not.toContain('patch the lexer');
    expect(later).toContain(`model call 2 of ${String(CODE_PROFILE.maxStepsPerTurn)}`);

    // The session's bundle carries this port, not the runtime's no-op: twenty big results come back masked.
    const messages: ModelMessage[] = [];
    for (let index = 0; index < 20; index += 1) {
      const id = `r${String(index)}`;
      messages.push({
        role: 'assistant',
        // Each call its own file: a repeated re-readable call also clears its older answer (a1cd1cd62), which this count is not about.
        content: [{ type: 'tool_use', id, name: 'read_file', input: { path: `a${String(index)}` } }],
      });
      messages.push({
        role: 'user',
        content: [
          { type: 'tool_result', toolUseId: id, content: JSON.stringify({ text: 'x'.repeat(2000) }), isError: false },
        ],
      });
    }
    const sent = qualityHooksFor(services, principal).context.mask(messages);
    const stubs = sent.flatMap((message) =>
      message.content.filter((block) => block.type === 'tool_result' && block.content.startsWith(MASK_STUB_PREFIX)),
    );
    expect(stubs).toHaveLength(15);
  });
});

describe('the previous turn’s list after the plan closed (2026-11-29)', () => {
  const todo = (index: number, content: string): Turn['steps'][number] => ({
    kind: 'tool',
    index,
    decision: 'mode',
    durationMs: 1,
    call: { id: `t${String(index)}`, name: 'todo_write', input: {} },
    outcome: { ok: true, value: { todos: [{ id: 'x', content, status: 'pending' }] } },
  });
  const close: Turn['steps'][number] = {
    kind: 'tool',
    index: 1,
    decision: 'mode',
    durationMs: 1,
    call: { id: 'c', name: 'close_plan', input: {} },
    outcome: { ok: true, value: { status: 'closed' } },
  };

  it('a list from before the close goes; one the turn wrote after closing the plan itself stays', () => {
    const before = { startedAt: 10, steps: [todo(0, 'old plan step')] };
    expect(earlierListOf(before, 15)).toBeNull();
    expect(earlierListOf(before, null)?.[0]?.content).toBe('old plan step');
    const after = { startedAt: 10, steps: [todo(0, 'old plan step'), close, todo(2, 'the tax table')] };
    expect(earlierListOf(after, 15)?.[0]?.content).toBe('the tax table');
    // A list written before its own close_plan is the closed plan's.
    expect(earlierListOf({ startedAt: 10, steps: [close, todo(2, 'x')].reverse() }, 15)).toBeNull();
  });
});
