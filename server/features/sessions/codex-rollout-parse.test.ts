/**
 * A Codex rollout read into a session's turns, on the file the REAL codex 0.171.0 wrote on 2026-11-29
 * (../engines/testing/codex/rollout-0.171.0.jsonl: three turns, the second and third with a shell call; the first
 * written by `thread/start`, the third after a `thread/resume`; paths and the long instructions shortened):
 *
 *  - the person's three messages are the three turns, never Codex's own context (the environment, skills): the
 *    negative control reads every user message as a turn and gets five;
 *  - the answer's words are model steps, the shell call and its output a model step's call and a tool step;
 *  - a turn ends at its `task_complete`: a file cut before it keeps that turn for the next read;
 *  - a steered message joins its turn's words; an older file (no `content_item_kinds`) is told apart by its tags.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readRollout, rolloutHead } from './codex-rollout-parse.ts';

const FIXTURE = readFileSync(new URL('../engines/testing/codex/rollout-0.171.0.jsonl', import.meta.url));
const THREAD = '01a229b6-afaf-7cb2-a912-84b346d930fa';

describe('a Codex rollout, read', () => {
  it('reads the real file into the person’s three turns', () => {
    const read = readRollout(FIXTURE, 0, 'active', Date.now());
    expect(read.threadId).toBe(THREAD);
    expect(read.cwd).toBe('/home/person/project');
    expect(read.cliVersion).toBe('0.171.0');
    expect(read.turns.map((turn) => turn.input)).toEqual(['hello there', 'RUN it', 'and again']);
    expect(read.nextOffset).toBe(FIXTURE.length);
    const [first, second] = read.turns;
    expect(first?.steps).toEqual([
      expect.objectContaining({ kind: 'model', text: 'echo: hello there', toolCalls: [], modelId: 'gpt-fake' }),
    ]);
    expect(second?.steps.map((step) => step.kind)).toEqual(['model', 'tool', 'model']);
    expect(second?.steps[0]).toMatchObject({
      kind: 'model',
      stopReason: 'tool_use',
      toolCalls: [{ name: 'shell', input: { cmd: 'echo hi > made.txt', yield_time_ms: 1000 } }],
    });
    expect(second?.steps[1]).toMatchObject({ kind: 'tool', outcome: { ok: true } });
    // Ids made from Codex's own turn ids: reading again saves the same turns.
    expect(readRollout(FIXTURE, 0, 'active', Date.now()).turns.map((turn) => turn.id)).toEqual(
      read.turns.map((turn) => turn.id),
    );
  });

  it('negative control: reading every user message as the person’s gives Codex’s own context as turns', () => {
    const lines = FIXTURE.toString('utf8')
      .split('\n')
      .filter((line) => line !== '');
    const users = lines.filter((line) => {
      const parsed = JSON.parse(line) as { type: string; payload: { type?: string; role?: string } };
      return parsed.type === 'response_item' && parsed.payload.type === 'message' && parsed.payload.role === 'user';
    });
    expect(users.length).toBeGreaterThan(3);
  });

  it('keeps an unfinished last turn for the next read, then takes it once the file is quiet', () => {
    const text = FIXTURE.toString('utf8');
    const lastEnd = text.lastIndexOf('"task_complete"');
    const cutAt = text.lastIndexOf('\n', lastEnd) + 1;
    const head = FIXTURE.subarray(0, cutAt);
    const open = readRollout(head, 0, 'active', Date.now());
    expect(open.turns.map((turn) => turn.input)).toEqual(['hello there', 'RUN it']);
    expect(open.nextOffset).toBeLessThan(cutAt);
    const rest = readRollout(FIXTURE.subarray(open.nextOffset), open.nextOffset, 'active', Date.now());
    expect(rest.turns.map((turn) => turn.input)).toEqual(['and again']);
    expect(readRollout(head, 0, 'quiet', Date.now()).turns).toHaveLength(3);
  });

  it('a steered message joins its turn; an older file is told apart by its tags', () => {
    const line = (type: string, payload: object) =>
      JSON.stringify({ timestamp: '2026-01-01T00:00:00Z', type, payload });
    const steered = [
      line('session_meta', { id: 't1', cwd: '/w' }),
      line('response_item', {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: 'SLOW one' }],
        internal_chat_message_metadata_passthrough: { turn_id: 'a', content_item_kinds: ['user.text'] },
      }),
      line('response_item', {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: 'steered words' }],
        internal_chat_message_metadata_passthrough: { turn_id: 'a', content_item_kinds: ['user.text'] },
      }),
      line('response_item', { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'ok' }] }),
      line('event_msg', { type: 'task_complete', turn_id: 'a' }),
    ].join('\n');
    expect(readRollout(Buffer.from(`${steered}\n`), 0, 'active', 0).turns.map((turn) => turn.input)).toEqual([
      'SLOW one\n\nsteered words',
    ]);
    const older = [
      line('session_meta', { id: 't2', cwd: '/w' }),
      line('response_item', {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: '<environment_context>\n<cwd>/w</cwd>\n</environment_context>' }],
      }),
      line('response_item', {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: '# AGENTS.md instructions for /w\n\nbe nice' }],
      }),
      line('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'fix the bug' }] }),
      line('response_item', { type: 'local_shell_call', call_id: 'c1', action: { type: 'exec', command: ['ls'] } }),
      line('response_item', { type: 'function_call_output', call_id: 'c1', output: 'Process exited with code 2' }),
      line('event_msg', { type: 'task_complete' }),
    ].join('\n');
    const read = readRollout(Buffer.from(`${older}\n`), 0, 'active', 0);
    expect(read.turns.map((turn) => turn.input)).toEqual(['fix the bug']);
    expect(read.turns[0]?.steps[1]).toMatchObject({ kind: 'tool', outcome: { ok: false } });
  });

  it('reads a rollout’s head', () => {
    const first = FIXTURE.toString('utf8').split('\n')[0] ?? '';
    expect(rolloutHead(first)).toMatchObject({ threadId: THREAD, cwd: '/home/person/project' });
    expect(rolloutHead('{"type":"event_msg","payload":{}}')).toBeNull();
  });
});
