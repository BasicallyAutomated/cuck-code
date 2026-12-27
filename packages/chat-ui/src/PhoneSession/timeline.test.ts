/** The phone's timeline (A2.38): what was asked, each step with its status, approvals marked, the agent's words. */
import { describe, expect, it } from 'vitest';
import type { Message } from '../types.ts';
import { flowRows, replyFlowOf } from '../reply/flow.ts';
import { timelineOf, waitingCount, type TimelineEntry } from './timeline.ts';

const at = '2026-11-13T12:00:00.000Z';
const base = { conversationId: 'c', status: 'complete', createdAt: at } as const;

describe('timelineOf', () => {
  it('a message the person sent mid-reply is a step where it landed; one carried to the next reply is not', () => {
    const steer = { type: 'steer', text: 'say BANANA', sentAt: at, afterStep: 1, nextReplyId: null } as const;
    const messages: Message[] = [
      {
        ...base,
        id: 'a',
        role: 'assistant',
        content: 'done',
        position: 2,
        parts: [
          { ...steer, id: 's1', status: 'delivered' },
          { ...steer, id: 's2', status: 'carried', afterStep: null, nextReplyId: 'r2' },
          { ...steer, id: 's3', status: 'returned', afterStep: null },
        ],
      },
    ];
    const entries = timelineOf(messages);
    expect(entries.map((entry) => (entry.kind === 'step' ? `${entry.id}:${entry.status}` : entry.kind))).toEqual([
      's1:done',
      's3:skipped',
      'said',
    ]);
  });

  it('orders the person’s words, the steps, then the reply, and marks what waits as an approval', () => {
    const messages: Message[] = [
      { ...base, id: 'u', role: 'user', content: 'do it', position: 1 },
      {
        ...base,
        id: 'a',
        role: 'assistant',
        content: 'done',
        position: 2,
        parts: [
          {
            type: 'command',
            id: 'c1',
            command: 'ls',
            cwd: '.',
            streamId: 's',
            status: 'succeeded',
            exitCode: 0,
            output: '',
            durationMs: 1,
          },
          {
            type: 'command',
            id: 'c2',
            command: 'rm',
            cwd: '.',
            streamId: 's',
            status: 'denied',
            exitCode: null,
            output: '',
            durationMs: null,
          },
          {
            type: 'permission_request',
            id: 'p',
            action: 'execute',
            tool: 'cmd.run',
            target: 'make',
            cwd: null,
            sessionRule: 'make',
            options: ['allow_once', 'deny'],
            status: 'pending',
            decision: null,
          },
        ],
      },
    ];
    const entries = timelineOf(messages);
    expect(entries.map((entry) => entry.kind)).toEqual(['asked', 'step', 'step', 'approval', 'said']);
    expect(entries.flatMap((entry) => (entry.kind === 'step' ? [entry.status] : []))).toEqual(['done', 'skipped']);
    expect(waitingCount(entries)).toBe(1);
  });

  it('an answered request is a step, not an approval', () => {
    const entries = timelineOf([
      {
        ...base,
        id: 'a',
        role: 'assistant',
        content: '',
        position: 1,
        parts: [
          {
            type: 'permission_request',
            id: 'p',
            action: 'edit',
            tool: 'fs.write',
            target: 'a.ts',
            cwd: null,
            sessionRule: 'edits',
            options: ['allow_once'],
            status: 'allowed',
            decision: 'allow_once',
          },
        ],
      },
    ]);
    expect(entries).toMatchObject([{ kind: 'step', status: 'done' }]);
    expect(waitingCount(entries)).toBe(0);
  });
});

/**
 * 2026-11-30, the owner on a phone. The phone drew every step first, then all the words in one
 * place, and no reasoning; now each reply is the rows of the one model the desk draws (../reply/flow.ts), in order.
 */
describe('timelineOf draws a reply in the order it came', () => {
  const command = {
    type: 'command',
    id: 'cmd',
    command: 'pnpm test',
    cwd: '.',
    streamId: 's',
    status: 'succeeded',
    exitCode: 0,
    output: '',
    durationMs: 1,
  } as const;
  const permission = {
    type: 'permission_request',
    id: 'perm',
    action: 'execute',
    tool: 'cmd.run',
    target: 'pnpm deploy',
    cwd: null,
    sessionRule: 'pnpm deploy',
    options: ['allow_once', 'deny'],
    status: 'pending',
    decision: null,
  } as const;
  /** [thinking, text, command, thinking, text, permission card, text], the last stretch still being written. */
  const PARTS: NonNullable<Message['parts']> = [
    { type: 'thinking', text: 'Look at the tests first.', durationMs: 800 },
    { type: 'text', text: 'Running the tests.' },
    command,
    { type: 'thinking', text: 'They pass; deploy next.' },
    { type: 'text', text: 'They pass.' },
    permission,
    { type: 'text', text: '' },
  ];
  const reply = (parts: NonNullable<Message['parts']>, status: Message['status'] = 'streaming'): Message => ({
    ...base,
    id: 'r',
    clientMessageId: 'r-key',
    role: 'assistant',
    status,
    content: parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join(''),
    position: 2,
    parts,
  });
  const order = (entries: readonly TimelineEntry[]): string[] =>
    entries.map((entry) =>
      entry.kind === 'said'
        ? `said:${entry.text}`
        : entry.kind === 'thinking'
          ? `thinking:${entry.item.part.text}`
          : entry.kind === 'step' || entry.kind === 'approval'
            ? `${entry.kind}:${entry.id}`
            : entry.kind,
    );

  it('reasoning, words, steps and cards where each came, live', () => {
    const entries = timelineOf([{ ...base, id: 'u', role: 'user', content: 'ship it', position: 1 }, reply(PARTS)]);
    expect(order(entries)).toEqual([
      'asked',
      'thinking:Look at the tests first.',
      'said:Running the tests.',
      'step:cmd',
      'thinking:They pass; deploy next.',
      'said:They pass.',
      'approval:perm',
      'said:',
    ]);
    // Only the last stretch carries the reply's actions; the reasoning still growing is the newest one's.
    expect(entries.flatMap((entry) => (entry.kind === 'said' ? [entry.last] : []))).toEqual([false, false, true]);
    expect(entries.flatMap((entry) => (entry.kind === 'thinking' ? [entry.item.last] : []))).toEqual([false, false]);
    expect(waitingCount(entries)).toBe(1);
  });

  it('keeps every entry its id while the reply grows (nothing remounts as it streams)', () => {
    const ids = (count: number) => timelineOf([reply(PARTS.slice(0, count))]).map((entry) => entry.id);
    for (let count = 1; count < PARTS.length; count += 1)
      expect(ids(count + 1).slice(0, ids(count).length)).toEqual(ids(count));
    expect(new Set(ids(PARTS.length)).size).toBe(ids(PARTS.length).length);
  });

  it('is the one model of a reply, row for row (the desk draws the same rows: it cannot drift from it)', () => {
    const parts: NonNullable<Message['parts']> = [
      ...PARTS.slice(0, 2),
      { type: 'tool_call', id: 'tu', name: 'Read', input: '{}' },
      { type: 'tool_result', toolCallId: 'tu', output: '{}', isError: false },
      {
        type: 'question',
        id: 'q',
        question: 'Which env?',
        options: [],
        multiple: false,
        allowText: true,
        askedBy: null,
        status: 'pending',
        answer: null,
      },
      ...PARTS.slice(2),
    ];
    for (const message of [reply(parts), reply(parts, 'complete')]) {
      const options = {
        showThinking: true,
        textKey: (key: string, index: number) => `${key}/${String(index)}`,
        ownCardTools: new Set<string>(),
      };
      const rows = flowRows(replyFlowOf(message, options), message.status === 'streaming', 0);
      const entries = timelineOf([message], () => rows);
      expect(entries.map((entry) => entry.kind)).toEqual(
        rows.map((row) =>
          row.kind === 'agent'
            ? row.part.type === 'permission_request' && row.part.status === 'pending'
              ? 'approval'
              : 'step'
            : row.kind === 'text'
              ? 'said'
              : row.kind === 'group'
                ? 'tools'
                : row.kind,
        ),
      );
      // Each entry draws its own row (the same object the desk draws).
      entries.forEach((entry, index) => {
        const row = rows[index];
        if (entry.kind === 'said' || entry.kind === 'thinking' || entry.kind === 'tool') expect(entry.item).toBe(row);
        if (entry.kind === 'tools') expect(entry.row).toBe(row);
      });
    }
  });

  it('a reply whose parts place no words keeps them after its parts', () => {
    const entries = timelineOf([reply([command, { type: 'thinking', text: 'done', durationMs: 1 }], 'complete')]);
    expect(entries.map((entry) => entry.kind)).toEqual(['step', 'thinking']);
    const saved = timelineOf([{ ...reply([command], 'complete'), content: 'All green.' }]);
    expect(order(saved)).toEqual(['step:cmd', 'said:All green.']);
  });
});
