/**
 * The line under a running reply (src/features/code/state/turn-status.ts, views/status/TurnStatus.tsx) and the growing
 * reasoning block (ReplyThinking with its elapsed time): never blank while a turn runs, each status from the parts
 * and the server's `message.activity`, its time ticking. The end-to-end proof over a real stream is
 * server/features/sessions/verify-live-activity.test.ts.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TURN_END_REVIEW_TARGET,
  type Message,
  type MessagePart,
  type ReplyActivity,
} from '../../../../src/api/contract/index.ts';
import { ReplyThinking } from '../../../../src/app/message-parts/ReplyThinking.tsx';
import { t } from '../../../../src/copy/index.ts';
import { replyItems } from '../../../../src/features/code/state/agent.ts';
import { toolTarget, turnStatusOf, type LiveActivity } from '../../../../src/features/code/state/turn-status.ts';
import { TurnStatusLine } from '../../../../src/features/code/views/status/TurnStatus.tsx';

const SINCE = '2026-11-25T12:00:00.000Z';
const live = (value: ReplyActivity, receivedAt = 1_000): LiveActivity => ({ value, receivedAt });
const reply = (parts: MessagePart[], content = ''): Pick<Message, 'parts' | 'content'> => ({ parts, content });
const call = (id: string, name: string, input: unknown): MessagePart => ({
  type: 'tool_call',
  id,
  name,
  input: JSON.stringify(input),
});
const command = (status: 'pending' | 'running' | 'succeeded'): MessagePart => ({
  type: 'command',
  id: 'cmd-1',
  command: 'npm install',
  cwd: '.',
  streamId: 'cmd-1',
  status,
  exitCode: null,
  output: '',
  durationMs: null,
});

describe('turnStatusOf', () => {
  it('a turn on Claude Code that has said nothing yet says Claude Code is starting, then the usual lines', () => {
    expect(turnStatusOf({ message: null, activity: null, waiting: 0, onClaudeCode: true }).kind).toBe('claudeStarting');
    expect(
      turnStatusOf({
        message: reply([{ type: 'thinking', text: 'Hm' }]),
        activity: null,
        waiting: 0,
        onClaudeCode: true,
      }).kind,
    ).toBe('thinking');
    expect(turnStatusOf({ message: null, activity: null, waiting: 1, onClaudeCode: true }).kind).toBe('approval');
  });

  it('is never blank: with nothing yet it waits for the model', () => {
    expect(turnStatusOf({ message: null, activity: null, waiting: 0 }).kind).toBe('model');
  });

  it('says what the model is doing: starting, thinking, writing a call, answering', () => {
    expect(
      turnStatusOf({
        message: reply([]),
        activity: live({ kind: 'model', since: SINCE, note: 'model-starting' }),
        waiting: 0,
      }).kind,
    ).toBe('modelStarting');
    // The GPU fleet says where it loads the model: "Loading qwen4-35b-a3b on node7 (RTX 5090)… 0:42".
    expect(
      turnStatusOf({
        message: reply([]),
        activity: live({ kind: 'model', since: SINCE, note: 'model-starting', detail: 'qwen4-35b-a3b on node7' }),
        waiting: 0,
      }),
    ).toMatchObject({ kind: 'modelLoading', target: 'qwen4-35b-a3b on node7' });
    expect(turnStatusOf({ message: reply([{ type: 'thinking', text: 'Hm' }]), activity: null, waiting: 0 }).kind).toBe(
      'thinking',
    );
    const writing = turnStatusOf({
      message: reply([{ type: 'thinking', text: 'Hm', durationMs: 900 }]),
      activity: live({ kind: 'writing_tool', since: SINCE, tool: 'write_file', target: 'src/app.ts' }),
      waiting: 0,
    });
    expect(writing).toMatchObject({ kind: 'writing', target: 'src/app.ts' });
    expect(
      turnStatusOf({
        message: reply([{ type: 'thinking', text: 'Hm', durationMs: 900 }], 'Here'),
        activity: null,
        waiting: 0,
      }).kind,
    ).toBe('answering');
  });

  it('a tool runs from the moment it was decided until its result; a command card says starting, then running', () => {
    const read = call('c1', 'read_file', { path: 'src/a.ts' });
    expect(turnStatusOf({ message: reply([read]), activity: null, waiting: 0 })).toMatchObject({
      kind: 'running',
      target: 'src/a.ts',
    });
    expect(
      turnStatusOf({
        message: reply([read, { type: 'tool_result', toolCallId: 'c1', output: '{}', isError: false }]),
        activity: null,
        waiting: 0,
      }).kind,
    ).toBe('model');
    const run = call('c2', 'run_command', { command: 'npm install' });
    expect(turnStatusOf({ message: reply([run, command('pending')]), activity: null, waiting: 0 }).kind).toBe(
      'starting',
    );
    expect(turnStatusOf({ message: reply([run, command('running')]), activity: null, waiting: 0 })).toMatchObject({
      kind: 'running',
      target: 'npm install',
    });
  });

  it('the person and the reviewer come first: approval, then the reviewer deciding', () => {
    const parts = [call('c2', 'run_command', { command: 'rm -rf build' }), command('pending')];
    const reviewing = live({ kind: 'reviewing', since: SINCE, target: 'rm -rf build' });
    expect(turnStatusOf({ message: reply(parts), activity: reviewing, waiting: 0 }).kind).toBe('reviewing');
    expect(turnStatusOf({ message: reply(parts), activity: reviewing, waiting: 1 }).kind).toBe('approval');
  });

  it('a finished answer under the end-of-turn review says so, never "waiting for the model" (2026-11-29)', () => {
    const answered = reply([]);
    const atEnd = live({ kind: 'reviewing', since: SINCE, target: TURN_END_REVIEW_TARGET });
    const status = turnStatusOf({ message: answered, activity: atEnd, waiting: 0 });
    expect(status.kind).toBe('reviewingAnswer');
    expect(String(t('code.agent.status.reviewingAnswer', { elapsed: '0:05' }))).toMatch(/answer is done.*reviewer/i);
    // Without the review, the same reply waits for the model.
    expect(turnStatusOf({ message: answered, activity: null, waiting: 0 }).kind).not.toBe('reviewingAnswer');
  });

  it('reads a tool’s target from its input', () => {
    expect(toolTarget('{"path":"a.ts","content":"x"}')).toBe('a.ts');
    expect(toolTarget('{"pattern":"TODO"}')).toBe('TODO');
    expect(toolTarget('not json')).toBe('');
  });
});

describe('replyItems', () => {
  it('gives every tool call a card in order, except those whose own card shows them (a command)', () => {
    const message = {
      id: 'a',
      role: 'assistant',
      content: '',
      status: 'streaming',
      createdAt: SINCE,
      parts: [
        call('c1', 'read_file', { path: 'a.ts' }),
        { type: 'tool_result', toolCallId: 'c1', output: 'x', isError: false },
        call('c2', 'run_command', { command: 'ls' }),
        command('running'),
        call('c3', 'grep', { pattern: 'x' }),
      ],
    } as unknown as Message;
    expect(replyItems(message).map((item) => (item.kind === 'tool' ? item.call.id : item.part.type))).toEqual([
      'c1',
      'command',
      'c3',
    ]);
    expect(replyItems(message)[2]).toMatchObject({ kind: 'tool', result: null });
  });
});

describe('TurnStatusLine and the growing reasoning block (the clock ticks)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-25T12:00:00.000Z'));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('says what runs with how long so far, and starts again when the status changes', () => {
    const running = turnStatusOf({
      message: reply([call('c1', 'read_file', { path: 'src/a.ts' })]),
      activity: null,
      waiting: 0,
    });
    const { rerender } = render(<TurnStatusLine status={running} />);
    expect(
      screen.getByText(String(t('code.agent.status.running', { target: 'src/a.ts', elapsed: '0:00' }))),
    ).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(
      screen.getByText(String(t('code.agent.status.running', { target: 'src/a.ts', elapsed: '0:03' }))),
    ).toBeTruthy();
    rerender(<TurnStatusLine status={turnStatusOf({ message: reply([]), activity: null, waiting: 1 })} />);
    expect(screen.getByText(String(t('code.agent.status.approval', { elapsed: '0:00' })))).toBeTruthy();
  });

  it("is words only on the desk (the reply's mark is the eye) and keeps the watching eye on the phone", () => {
    const status = turnStatusOf({ message: reply([]), activity: null, waiting: 0 });
    const { container, rerender } = render(<TurnStatusLine status={status} />);
    expect(container.querySelector('svg')).toBeNull();
    rerender(<TurnStatusLine status={status} compact />);
    expect(container.querySelector('svg[data-ui="swell-indicator"]')).toHaveAttribute('data-state', 'watching');
  });

  it('says when the earlier steps are being summarised, over whatever the parts last said', () => {
    const status = turnStatusOf({
      message: reply([
        call('c1', 'read_file', { path: 'src/a.ts' }),
        { type: 'tool_result', toolCallId: 'c1', output: 'x', isError: false },
      ]),
      activity: live({ kind: 'compacting', since: SINCE }, Date.now()),
      waiting: 0,
    });
    expect(status.kind).toBe('compacting');
    render(<TurnStatusLine status={status} />);
    expect(screen.getByText(String(t('code.agent.status.compacting', { elapsed: '0:00' })))).toBeTruthy();
  });

  it('the reasoning block grows as its text does and says how long it has been thinking', () => {
    const { rerender, container } = render(
      <ReplyThinking rowKey="a" part={{ type: 'thinking', text: 'Reading the file' }} streaming stopped={false} />,
    );
    expect(screen.getByText(String(t('ui.thinkingBlock.streamingFor', { elapsed: '0:00' })))).toBeTruthy();
    expect(container.textContent).toContain('Reading the file');
    act(() => {
      vi.advanceTimersByTime(12_000);
    });
    rerender(
      <ReplyThinking
        rowKey="a"
        part={{ type: 'thinking', text: 'Reading the file\nNow the tests' }}
        streaming
        stopped={false}
      />,
    );
    expect(screen.getByText(String(t('ui.thinkingBlock.streamingFor', { elapsed: '0:12' })))).toBeTruthy();
    expect(container.textContent).toContain('Now the tests');
    // Once it is over it says how long it took, no ticking.
    rerender(
      <ReplyThinking
        rowKey="a"
        part={{ type: 'thinking', text: 'Reading the file\nNow the tests', durationMs: 12_000 }}
        streaming
        stopped={false}
      />,
    );
    expect(screen.queryByText(String(t('ui.thinkingBlock.streamingFor', { elapsed: '0:12' })))).toBeNull();
  });
});
