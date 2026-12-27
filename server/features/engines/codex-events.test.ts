/**
 * Codex's app-server messages as engine events, on the sequences the real `codex app-server` 0.171.0 sent on 2026-11-29
 * (a local stand-in model provider, no account; ids and paths shortened):
 *
 *  - a turn's words arrive as deltas, its tokens as the thread's running total, and its end as `turn/completed`;
 *  - a failed turn re-sends the total unchanged: counting each update's `last` would bill its 107 tokens twice (the
 *    negative control below does exactly that and is caught);
 *  - a usage limit is `codexErrorInfo: usageLimitExceeded`, and its reset comes from the account's usage windows;
 *  - its approvals (a command, an MCP tool call) are cards, and the person's decision is the answer Codex takes.
 */
import { describe, expect, it } from 'vitest';
import type { EngineEvent } from '@cuckcode/agent-runtime';
import { answerFor, CodexEventMapper, resetOfLimits, type CodexAsk } from './codex-events.ts';

const THREAD = '01a229a8-9925-7d11-86d3-02a4277bf1c7';
const scrub = (text: string): string => text.replaceAll('sk-secret', '[redacted]');

const usage = (total: number, input: number, cached: number, output: number, last = total) => ({
  threadId: THREAD,
  turnId: 't',
  tokenUsage: {
    total: {
      totalTokens: total,
      inputTokens: input,
      cachedInputTokens: cached,
      cacheWriteInputTokens: 0,
      outputTokens: output,
      reasoningOutputTokens: 0,
    },
    last: {
      totalTokens: last,
      inputTokens: 100,
      cachedInputTokens: 40,
      cacheWriteInputTokens: 0,
      outputTokens: 7,
      reasoningOutputTokens: 2,
    },
    modelContextWindow: 258_400,
  },
});
const turn = (id: string, status: string, error: unknown = null) => ({
  threadId: THREAD,
  turn: { id, items: [], status, error, startedAt: 1, completedAt: 1, durationMs: 101 },
});

function feed(mapper: CodexEventMapper, messages: readonly [string, Record<string, unknown>][]): EngineEvent[] {
  return messages.flatMap(([method, params]) => mapper.notification(method, params));
}

function started(): CodexEventMapper {
  const mapper = new CodexEventMapper(scrub);
  expect(mapper.started(THREAD, 'gpt-fake')).toEqual([
    { type: 'started', engineSessionId: THREAD, modelId: 'gpt-fake' },
  ]);
  return mapper;
}

describe('the Codex event mapper', () => {
  it('turns a turn into words, a replayed message and one cost', () => {
    const mapper = started();
    const events = feed(mapper, [
      ['turn/started', turn('t1', 'inProgress')],
      [
        'item/completed',
        {
          item: { type: 'userMessage', id: 'u1', content: [{ type: 'text', text: 'hello there' }] },
          threadId: THREAD,
          turnId: 't1',
        },
      ],
      ['item/started', { item: { type: 'agentMessage', id: 'msg_1', text: '' }, threadId: THREAD, turnId: 't1' }],
      ['item/agentMessage/delta', { threadId: THREAD, turnId: 't1', itemId: 'msg_1', delta: 'echo' }],
      ['item/agentMessage/delta', { threadId: THREAD, turnId: 't1', itemId: 'msg_1', delta: ': hello there' }],
      [
        'item/completed',
        { item: { type: 'agentMessage', id: 'msg_1', text: 'echo: hello there' }, threadId: THREAD, turnId: 't1' },
      ],
      ['thread/tokenUsage/updated', usage(107, 100, 40, 7)],
      ['turn/completed', turn('t1', 'completed')],
    ]);
    expect(events).toEqual([
      { type: 'replayed', text: 'hello there' },
      { type: 'text.delta', text: 'echo' },
      { type: 'text.delta', text: ': hello there' },
      {
        type: 'cost',
        costUsd: null,
        inputTokens: 60,
        outputTokens: 7,
        cacheReadTokens: 40,
        cacheWriteTokens: 0,
        durationMs: 101,
        modelId: 'gpt-fake',
      },
    ]);
    expect(mapper.activeTurn).toBeNull();
  });

  it('counts a failed turn’s tokens once, though Codex re-sends the total (negative control: counting `last`)', () => {
    const mapper = started();
    const first = feed(mapper, [
      ['turn/started', turn('t1', 'inProgress')],
      ['thread/tokenUsage/updated', usage(321, 300, 120, 21, 107)],
      ['turn/completed', turn('t1', 'completed')],
    ]);
    expect(first.filter((e) => e.type === 'cost')).toHaveLength(1);
    const limitError = {
      message: 'You’ve hit your usage limit. Upgrade to Pro or try again at 6:53 PM.',
      codexErrorInfo: 'usageLimitExceeded',
      additionalDetails: null,
    };
    const resetsAt = 1_796_000_000;
    const events = feed(mapper, [
      ['turn/started', turn('t2', 'inProgress')],
      // the real 0.171.0 sent the unchanged total again before failing the turn
      ['thread/tokenUsage/updated', usage(321, 300, 120, 21, 107)],
      [
        'account/rateLimits/updated',
        {
          rateLimits: {
            primary: { usedPercent: 100, windowDurationMins: 300, resetsAt },
            secondary: { usedPercent: 30, resetsAt: resetsAt + 9_000 },
          },
        },
      ],
      ['error', { error: limitError, willRetry: false, threadId: THREAD, turnId: 't2' }],
      ['turn/completed', turn('t2', 'failed', limitError)],
    ]);
    // Nothing was used in the failed turn: no cost row, and the run ends saying when the account comes back.
    expect(events).toEqual([
      {
        type: 'ended',
        reason: 'failed',
        error: limitError.message,
        limit: { resetsAt: new Date(resetsAt * 1000).toISOString() },
      },
    ]);
    // The negative control: summing every update's `last` would have counted 107 more tokens for the failed turn.
    const naive = [usage(321, 300, 120, 21, 107), usage(321, 300, 120, 21, 107)].reduce(
      (sum, update) => sum + update.tokenUsage.last.totalTokens,
      0,
    );
    expect(naive).toBe(214);
  });

  it('an error that is not a usage limit carries no limit (control)', () => {
    const mapper = started();
    const events = feed(mapper, [
      ['turn/started', turn('t1', 'inProgress')],
      ['turn/completed', turn('t1', 'failed', { message: 'stream disconnected: sk-secret', codexErrorInfo: 'other' })],
    ]);
    expect(events).toEqual([{ type: 'ended', reason: 'failed', error: 'stream disconnected: [redacted]' }]);
  });

  it('a command, a file change and an MCP tool call are tools, then cards', () => {
    const mapper = started();
    const command = {
      type: 'commandExecution',
      id: 'call_2',
      command: "/bin/bash -lc 'echo hi > made.txt'",
      status: 'inProgress',
      exitCode: null,
    };
    expect(feed(mapper, [['item/started', { item: command, threadId: THREAD, turnId: 't' }]])).toEqual([
      { type: 'tool', name: 'shell', target: "/bin/bash -lc 'echo hi > made.txt'", ok: null },
    ]);
    const asked = mapper.request('item/commandExecution/requestApproval', '0', {
      kind: 'command',
      threadId: THREAD,
      itemId: 'call_2',
      command: "/bin/bash -lc 'echo hi > made.txt'",
      availableDecisions: [
        'accept',
        { acceptWithExecpolicyAmendment: { execpolicy_amendment: ['/bin/bash'] } },
        'cancel',
      ],
    });
    expect(asked.events).toEqual([
      { type: 'permission', requestId: '0', tool: 'shell', target: "/bin/bash -lc 'echo hi > made.txt'" },
    ]);
    expect(
      feed(mapper, [
        [
          'item/completed',
          {
            item: { ...command, status: 'failed', exitCode: 2, aggregatedOutput: 'no such file' },
            threadId: THREAD,
            turnId: 't',
          },
        ],
      ]),
    ).toEqual([
      { type: 'tool', name: 'shell', target: "/bin/bash -lc 'echo hi > made.txt'", ok: false, detail: 'no such file' },
    ]);
    const mcp = mapper.request('mcpServer/elicitation/request', '1', {
      threadId: THREAD,
      serverName: 'app',
      mode: 'form',
      message: 'Allow the app MCP server to run tool "echo_tool"?',
      requestedSchema: { type: 'object', properties: {} },
      _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: 'echo_tool', tool_params: { text: 'ping' } },
    });
    expect(mcp.events).toEqual([{ type: 'permission', requestId: '1', tool: 'mcp__app__echo_tool', target: 'ping' }]);
    // Any other elicitation (a server asking the person for data) is declined at once, never a card.
    const form = mapper.request('mcpServer/elicitation/request', '2', { serverName: 'x', mode: 'form', _meta: null });
    expect(form).toEqual({ events: [], ask: null, answer: { action: 'decline', content: null, _meta: null } });
  });

  it('answers each kind of question as Codex takes it', () => {
    const command: CodexAsk = { kind: 'command', tool: 'shell', decisions: ['accept', 'cancel'] };
    // Codex did not offer `decline` here: a deny cancels; with no "for this session" offered, a session allow accepts.
    expect(answerFor(command, 'deny')).toEqual({ decision: 'cancel' });
    expect(answerFor(command, 'allow_session')).toEqual({ decision: 'accept' });
    const offered: CodexAsk = { kind: 'command', tool: 'shell', decisions: null };
    expect(answerFor(offered, 'deny')).toEqual({ decision: 'decline' });
    expect(answerFor(offered, 'allow_session')).toEqual({ decision: 'acceptForSession' });
    expect(answerFor({ kind: 'mcp-tool', tool: 'mcp__app__x' }, 'allow_once')).toEqual({
      action: 'accept',
      content: null,
      _meta: null,
    });
    expect(answerFor({ kind: 'mcp-tool', tool: 'mcp__app__x' }, 'deny')).toEqual({
      action: 'decline',
      content: null,
      _meta: null,
    });
  });

  it('a question becomes question cards and Codex is told they were shown; a secret one never is', () => {
    const mapper = started();
    const mapped = mapper.request('item/tool/requestUserInput', '3', {
      threadId: THREAD,
      questions: [
        {
          id: 'q1',
          header: 'Colour',
          question: 'Which colour?',
          isOther: true,
          isSecret: false,
          options: [{ label: 'Red', description: 'warm' }],
        },
        { id: 'q2', header: 'Token', question: 'Paste your token', isOther: true, isSecret: true, options: null },
      ],
    });
    expect(mapped.events).toEqual([
      {
        type: 'question',
        requestId: '3',
        questions: [
          {
            question: 'Which colour?',
            header: 'Colour',
            options: [{ label: 'Red', description: 'warm' }],
            multiple: false,
          },
        ],
      },
    ]);
    expect(Object.keys((mapped.answer as { answers: Record<string, unknown> }).answers)).toEqual(['q1', 'q2']);
  });

  it('another thread’s events are skipped unless it is a subagent of the run', () => {
    const mapper = started();
    const other = { type: 'commandExecution', id: 'c9', command: 'ls', status: 'inProgress' };
    expect(feed(mapper, [['item/started', { item: other, threadId: 'someone-else', turnId: 't' }]])).toEqual([]);
    feed(mapper, [
      [
        'item/started',
        {
          item: {
            type: 'collabAgentToolCall',
            id: 'spawn1',
            tool: 'spawnAgent',
            prompt: 'look',
            receiverThreadIds: ['child-1'],
          },
          threadId: THREAD,
          turnId: 't',
        },
      ],
    ]);
    expect(feed(mapper, [['item/started', { item: other, threadId: 'child-1', turnId: 't' }]])).toEqual([
      { type: 'tool', name: 'shell', target: 'ls', ok: null, by: 'spawn1' },
    ]);
  });

  it('a usage limit resets when its full window does', () => {
    expect(
      resetOfLimits({
        primary: { usedPercent: 100, resetsAt: 2_000_000_000 },
        secondary: { usedPercent: 10, resetsAt: 1_900_000_000 },
      }),
    ).toBe(new Date(2_000_000_000 * 1000).toISOString());
    expect(resetOfLimits({ primary: null, secondary: null })).toBeNull();
    expect(resetOfLimits(null)).toBeNull();
  });
});
