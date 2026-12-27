/**
 * Claude Code's stream and its background tasks, from the sequences the real CLI (2.1.318) printed on 2026-11-28:
 *
 *  - on resume after a run's end stopped a background task, a `task_notification` (stopped), a new `init` and a result
 *    of NO model turn come before the answer; that result is not the answer (it ended a turn before the message was
 *    read: the reply to the person's answers came back empty);
 *  - while a background agent is still running the answer carries `more` (it reports back as a later turn of the same
 *    message), and a shell command left in the background does not hold the turn.
 */
import { describe, expect, it } from 'vitest';
import type { EngineEvent } from '@cuckcode/agent-runtime';
import { ClaudeStreamParser } from './claude-stream.ts';

const session = 'aa8e29ad-337c-4a95-b282-687d8bd7f01d';
const init = { type: 'system', subtype: 'init', session_id: session, model: 'claude-haiku-5-5' };
const text = (words: string) => ({
  type: 'assistant',
  message: { role: 'assistant', content: [{ type: 'text', text: words }] },
  session_id: session,
});
const result = (numTurns: number, words: string, total: number) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  num_turns: numTurns,
  duration_ms: numTurns === 0 ? 65 : 1406,
  result: words,
  session_id: session,
  total_cost_usd: total,
  usage: { input_tokens: 10, output_tokens: 2 },
});
const tasks = (list: readonly { task_id: string; task_type: string }[]) => ({
  type: 'system',
  subtype: 'background_tasks_changed',
  tasks: list,
  session_id: session,
});
const notice = (status: string) => ({
  type: 'system',
  subtype: 'task_notification',
  task_id: 'b3wetms6x',
  status,
  session_id: session,
});

function run(lines: readonly object[]): EngineEvent[] {
  const parser = new ClaudeStreamParser((words) => words);
  return lines.flatMap((line) => parser.parse(JSON.stringify(line)));
}
const costs = (events: readonly EngineEvent[]) =>
  events.flatMap((event) => (event.type === 'cost' ? [{ more: event.more === true }] : []));

describe('Claude Code’s stream around its background tasks', () => {
  it('a stopped task’s notice and its empty result are not the answer; the answer after them is', () => {
    const events = run([notice('stopped'), init, result(0, '', 0.01), init, text('ok'), result(1, 'ok', 0.02)]);
    expect(costs(events)).toEqual([{ more: false }]);
    expect(events.filter((event) => event.type === 'text.delta').map((event) => event.text)).toEqual(['ok']);
  });

  it('a result of no model turn without a notice still ends the turn (a local command such as /compact)', () => {
    expect(costs(run([init, result(0, '', 0.01)]))).toEqual([{ more: false }]);
  });

  it('the answer while a background agent runs carries more; the report after it ends the turn', () => {
    const agent = { task_id: 'bagent1', task_type: 'local_agent' };
    const events = run([
      init,
      tasks([agent]),
      text('agent started'),
      result(1, 'agent started', 0.01),
      notice('completed'),
      tasks([]),
      init,
      text('agent done'),
      result(1, 'agent done', 0.02),
    ]);
    expect(costs(events)).toEqual([{ more: true }, { more: false }]);
  });

  it('a workflow left in the background holds the turn like a background agent (the supervisor reads it as busy)', () => {
    // 2026-11-29: the Workflow tool's task (`whp1zwqcj`) ran nine lanes in the background after the answer.
    const workflow = { task_id: 'whp1zwqcj', task_type: 'local_workflow' };
    expect(costs(run([init, tasks([workflow]), text('lanes started'), result(1, 'lanes started', 0.01)]))).toEqual([
      { more: true },
    ]);
  });

  it('a shell command left in the background does not hold the turn', () => {
    const shell = { task_id: 'bzb3w3kky', task_type: 'local_bash' };
    expect(costs(run([init, tasks([shell]), text('started'), result(1, 'started', 0.01)]))).toEqual([{ more: false }]);
  });

  it('an answer the person interrupted ends as an answer (more while agents run), not as the run failing', () => {
    // 2026-12-01: the person's Stop while background agents work interrupts only the answer (./run.ts › personStop).
    const agent = { task_id: 'bagent1', task_type: 'local_agent' };
    const stub = {
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      num_turns: 1,
      total_cost_usd: 0,
      usage: { input_tokens: 0, output_tokens: 0 },
      session_id: session,
    };
    const parser = new ClaudeStreamParser((words) => words);
    const parse = (line: object) => parser.parse(JSON.stringify(line));
    [init, tasks([agent]), text('agent started'), result(1, 'agent started', 0.5)].forEach(parse);
    expect(parser.backgroundAgents()).toBe(1);
    parser.interrupted();
    const interrupted = parse(stub);
    expect(interrupted).toEqual([expect.objectContaining({ type: 'cost', costUsd: null, more: true })]);
    // Its stub total of 0 is not the session's: the next result counts only its own growth.
    const next = parse(result(1, 'agent done', 0.7));
    expect(next).toEqual([expect.objectContaining({ type: 'cost' })]);
    expect((next[0] as Extract<EngineEvent, { type: 'cost' }>).costUsd).toBeCloseTo(0.2);
    // Without an interrupt, the same error result is the run failing (the negative control).
    expect(run([stub])).toEqual([expect.objectContaining({ type: 'ended', reason: 'failed' })]);
  });
});

/**
 * Steering (2.1.318 with `--replay-user-messages`, measured on apphost 2026-11-29): a second message written to stdin
 * while a step ran was echoed right after that step's tool result and answered in the same `result`; one written while
 * the last answer was written came after that answer's `result`, as a turn of its own (a new `init`, its echo, its
 * answer, a second `result`). The run's own message is echoed first.
 */
describe('Claude Code’s stream when a message is sent while it works', () => {
  const echo = (words: string, parent: string | null = null) => ({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text: words }] },
    parent_tool_use_id: parent,
    session_id: session,
    isReplay: true,
  });
  const call = {
    type: 'assistant',
    message: {
      role: 'assistant',
      content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'sleep 5' } }],
    },
    session_id: session,
  };
  const output = {
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '(Bash completed with no output)' }],
    },
    session_id: session,
  };
  const kinds = (events: readonly EngineEvent[]) =>
    events.flatMap((event) =>
      event.type === 'replayed' ? [`echo:${event.text}`] : event.type === 'cost' ? ['result'] : [],
    );

  it('each echo is a `replayed` event where it was taken: mid-step, after the tool result, one result', () => {
    const events = run([
      init,
      echo('run sleep 5'),
      call,
      output,
      echo('also BANANA'),
      text('Done. BANANA'),
      result(4, 'Done.', 0.01),
    ]);
    expect(kinds(events)).toEqual(['echo:run sleep 5', 'echo:also BANANA', 'result']);
    // The tool's result comes before the echo.
    const order = events.map((event) => event.type);
    const echoes = order.flatMap((type, at) => (type === 'replayed' ? [at] : []));
    expect(echoes[1]).toBeGreaterThan(order.lastIndexOf('tool'));
  });

  it('sent during the last answer: its echo follows the first result, and a second result answers it', () => {
    const events = run([
      init,
      echo('write a story'),
      text('story'),
      result(1, 'story', 0.01),
      init,
      echo('also BANANA'),
      text('story BANANA'),
      result(1, 'story BANANA', 0.02),
    ]);
    expect(kinds(events)).toEqual(['echo:write a story', 'result', 'echo:also BANANA', 'result']);
  });

  it('a subagent’s own prompt is not a message of the person’s', () => {
    expect(kinds(run([init, echo('work on it', 'toolu_9')]))).toEqual([]);
  });
});

describe('Claude Code’s own compaction (its `compact_boundary`)', () => {
  const boundary = (metadata: object | undefined) => ({
    type: 'system',
    subtype: 'compact_boundary',
    session_id: session,
    uuid: 'b0',
    ...(metadata === undefined ? {} : { compact_metadata: metadata }),
  });
  const compacted = (events: readonly EngineEvent[]) => events.filter((event) => event.type === 'compacted');

  it('passes on the numbers Claude Code reported, never an estimate of its own', () => {
    expect(compacted(run([init, boundary({ trigger: 'manual', pre_tokens: 539_012, post_tokens: 41_200 })]))).toEqual([
      { type: 'compacted', trigger: 'manual', tokensBefore: 539_012, tokensAfter: 41_200 },
    ]);
    // An older CLI reports only the size before: the size after is unknown, not made up.
    expect(compacted(run([init, boundary({ trigger: 'auto', pre_tokens: 160_000 })]))).toEqual([
      { type: 'compacted', trigger: 'automatic', tokensBefore: 160_000, tokensAfter: null },
    ]);
    // A frame without its metadata (the CLI itself drops those) says nothing.
    expect(compacted(run([init, boundary(undefined)]))).toEqual([]);
  });
});
