/**
 * `get_session` (A2.3's AI tool): a model in a session reads its own session's summary through the runtime — title,
 * mode, the turn's request and reply text — and another person's session (absent from the caller's store) is
 * answered as withheld, never as an empty session.
 */
import { createRuntime, type AgentSession } from '@cuckcode/agent-runtime';
import { CODE_PROFILE } from '@cuckcode/agent-runtime/profiles';
import {
  countingIds,
  done,
  fakePorts,
  manualClock,
  memorySessionStore,
  scriptedModel,
} from '@cuckcode/agent-runtime/testing';
import { describe, expect, it } from 'vitest';
import { jsonSchemaOf } from './support.ts';

const io = { emit: () => undefined, askPerson: () => Promise.resolve('deny' as const) };

describe('get_session', () => {
  it('summarises the caller’s session and withholds one it cannot read', async () => {
    const clock = manualClock();
    const newId = countingIds('s');
    const sessions = memorySessionStore(newId, clock);
    const model = scriptedModel([
      [{ type: 'text.delta', text: 'The tests pass.' }, done('end_turn')],
      [{ type: 'tool_use', id: 'g1', name: 'get_session', input: {} }, done('tool_use')],
      [done('end_turn')],
      [{ type: 'tool_use', id: 'g2', name: 'get_session', input: { session_id: 'someone-else' } }, done('tool_use')],
      [done('end_turn')],
    ]);
    const runtime = createRuntime(fakePorts({ model, sessions, clock, newId }), CODE_PROFILE, { jsonSchemaOf });
    expect(runtime.catalogue.forFolders(CODE_PROFILE.toolFolders).some((tool) => tool.name === 'get_session')).toBe(
      true,
    );
    const session: AgentSession = await runtime.createSession({
      projectId: 'p',
      title: 'Fix the math test',
      ceiling: { max: 'acceptEdits', reason: 'keys' },
    });
    const signal = new AbortController().signal;
    await runtime.runTurn(session.id, 'run the tests', io, signal);
    const own = await runtime.runTurn(session.id, 'what did we do?', io, signal);
    const step = own.steps.find((candidate) => candidate.kind === 'tool');
    expect(step?.kind === 'tool' && step.outcome.ok).toBe(true);
    const value = step?.kind === 'tool' && step.outcome.ok ? (step.outcome.value as Record<string, unknown>) : {};
    expect(value['title']).toBe('Fix the math test');
    expect(value['mode']).toBe('ask');
    expect(value['turns']).toEqual([
      {
        id: expect.any(String) as string,
        status: 'done',
        request: 'run the tests',
        reply: 'The tests pass.',
        toolCalls: 0,
        error: null,
      },
    ]);
    const other = await runtime.runTurn(session.id, 'and the other session?', io, signal);
    const refused = other.steps.find((candidate) => candidate.kind === 'tool');
    expect(refused?.kind === 'tool' && !refused.outcome.ok && refused.outcome.reason).toBe('withheld');
  });
});
