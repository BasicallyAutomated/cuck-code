/**
 * Claude Code's transcript, read (./claude-transcript-parse.ts): turns from a person's words to the next, tool calls
 * named with their outputs cut, Claude Code's own notes and a subagent's lines left out, and an unfinished last turn
 * left for the next read (its first byte is where that read starts), unless the file has gone quiet.
 */
import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OUTPUT_CHARS, readTranscript, turnIdOf, type TranscriptTurn } from './claude-transcript-parse.ts';
import { readTurns } from './claude-transcripts.ts';

const line = (value: object): string => `${JSON.stringify({ cwd: '/work/p', sessionId: 's-1', ...value })}\n`;
const user = (uuid: string, content: unknown, extra: object = {}) =>
  line({ type: 'user', uuid, timestamp: '2026-11-20T10:00:00.000Z', message: { role: 'user', content }, ...extra });
const assistant = (content: unknown) =>
  line({
    type: 'assistant',
    uuid: 'a',
    timestamp: '2026-11-20T10:00:01.000Z',
    message: { role: 'assistant', model: 'm-1', content },
  });

describe('reading a Claude Code transcript', () => {
  it('splits turns at a person’s words, names tools, cuts outputs, and skips Claude Code’s own notes', () => {
    const text =
      user('11111111-1111-4111-8111-111111111111', 'fix it') +
      assistant([{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }]) +
      user('x', [{ type: 'tool_result', tool_use_id: 't1', content: 'x'.repeat(OUTPUT_CHARS + 50) }]) +
      assistant([{ type: 'text', text: 'fixed' }]) +
      user('m', '<command-name>/clear</command-name>', { isMeta: true }) +
      line({ type: 'assistant', isSidechain: true, message: { content: [{ type: 'text', text: 'a subagent' }] } }) +
      user('22222222-2222-4222-8222-222222222222', 'and a test') +
      assistant([{ type: 'text', text: 'added' }]);
    const read = readTranscript(Buffer.from(text), 0, 'settled', 0);
    expect(read.cwd).toBe('/work/p');
    expect(read.engineSessionId).toBe('s-1');
    expect(read.turns.map((turn) => turn.input)).toEqual(['fix it', 'and a test']);
    expect(read.turns[0]?.id).toBe('11111111-1111-4111-8111-111111111111');
    const [call, tool, words] = read.turns[0]?.steps ?? [];
    expect(call).toMatchObject({ kind: 'model', toolCalls: [{ name: 'Bash' }] });
    expect(tool).toMatchObject({ kind: 'tool', call: { name: 'Bash' }, outcome: { ok: true } });
    expect((tool as { outcome: { value: string } }).outcome.value.length).toBeLessThan(OUTPUT_CHARS + 20);
    expect(words).toMatchObject({ kind: 'model', text: 'fixed' });
    expect(JSON.stringify(read.turns)).not.toContain('a subagent');
    expect(read.nextOffset).toBe(Buffer.byteLength(text));
  });

  it('leaves an unfinished turn (and a half-written line) for the next read, unless the file is quiet', () => {
    const done = user('u1', 'one') + assistant([{ type: 'text', text: 'ok' }]);
    const open = user('u2', 'two') + assistant([{ type: 'tool_use', id: 't', name: 'Read', input: {} }]);
    const bytes = Buffer.from(`${done}${open}{"type":"assi`);
    const read = readTranscript(bytes, 100, 'settled', 0);
    expect(read.turns.map((turn) => turn.input)).toEqual(['one']);
    expect(read.nextOffset).toBe(100 + Buffer.byteLength(done));
    // Words just written may be followed by a tool call: an active file keeps even a turn that ends in words open.
    expect(readTranscript(Buffer.from(done), 0, 'active', 0).turns).toEqual([]);
    expect(readTranscript(Buffer.from(`${done}${open}`), 0, 'quiet', 0).turns.map((turn) => turn.input)).toEqual([
      'one',
      'two',
    ]);
  });

  it('makes a stable uuid from a line id that is not one', () => {
    expect(turnIdOf('abc')).toBe(turnIdOf('abc'));
    expect(turnIdOf('abc')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('a quiet transcript read a window at a time (2026-11-29: an imported session lost the tail of 22 of 1,715 turns)', () => {
  const turn = (n: number) =>
    user(`${String(n)}1111111-1111-4111-8111-111111111111`, `task ${String(n)}`) +
    assistant([{ type: 'tool_use', id: `t${String(n)}a`, name: 'Bash', input: { command: 'ls' } }]) +
    user(`r${String(n)}a`, [{ type: 'tool_result', tool_use_id: `t${String(n)}a`, content: 'listing' }]) +
    assistant([{ type: 'tool_use', id: `t${String(n)}b`, name: 'Read', input: { file_path: 'x' } }]) +
    user(`r${String(n)}b`, [{ type: 'tool_result', tool_use_id: `t${String(n)}b`, content: 'contents' }]) +
    assistant([{ type: 'text', text: `done ${String(n)}` }]);

  it('never closes the last turn of a window that stops mid-file, however quiet the file', () => {
    const text = turn(1) + turn(2);
    const cutAt = text.indexOf('"t2b"');
    const read = readTranscript(Buffer.from(text.slice(0, text.lastIndexOf('\n', cutAt) + 1)), 0, 'quiet', 0, false);
    expect(read.turns.map((t) => t.input)).toEqual(['task 1']);
    expect(read.nextOffset).toBe(Buffer.byteLength(turn(1)));
  });

  it('reads every turn whole through windows far smaller than a turn', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'transcript-window-'));
    const file = join(dir, 's.jsonl');
    const text = turn(1) + turn(2) + turn(3);
    await writeFile(file, text);
    const size = Buffer.byteLength(text);
    const seen: TranscriptTurn[] = [];
    let offset = 0;
    for (let pass = 0; pass < 50 && offset < size; pass += 1) {
      const read = await readTurns(file, offset, size, 'quiet', 0, 120);
      seen.push(...read.turns);
      offset = read.nextOffset;
    }
    expect(seen.map((t) => [t.input, t.steps.length])).toEqual([
      ['task 1', 5],
      ['task 2', 5],
      ['task 3', 5],
    ]);
    await rm(dir, { recursive: true, force: true });
  });
});

describe('a background task notice Claude Code queued into the session', () => {
  it('is never read as the person starting a turn', () => {
    const text =
      user('11111111-1111-4111-8111-111111111111', 'do the thing') +
      assistant([{ type: 'text', text: 'done' }]) +
      user('n1', '<task-notification>\n<task-id>w1</task-id>\n<status>stopped</status>\n</task-notification>') +
      assistant([{ type: 'text', text: 'noted' }]);
    const read = readTranscript(Buffer.from(text), 0, 'settled', 0);
    expect(read.turns.map((t) => t.input)).toEqual(['do the thing']);
  });
});
