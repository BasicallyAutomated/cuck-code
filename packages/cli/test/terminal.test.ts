/** Brand colours in the terminal (levels, NO_COLOR, fallbacks), markdown and the coding-part widgets. */
import { describe, expect, it } from 'vitest';
import { brand } from '../../../brand/brand.config.ts';
import type { BrandTerminal } from '../../../brand/types.ts';
import type { CheckpointPart, CommandPart, FileEditPart, TestRunPart } from '../../sdk/src/index.ts';
import {
  createPainter,
  detectColorLevel,
  detectScheme,
  nearest16,
  nearest256,
  stripAnsi,
} from '../src/terminal/colors.ts';
import { renderMarkdown } from '../src/terminal/markdown.ts';
import { truncate, visibleWidth } from '../src/terminal/layout.ts';
import { renderFileEdit, renderPart, renderTestRun } from '../src/terminal/parts.ts';
import { itemDone, renderItem, renderTurn, turnText } from '../src/terminal/turn-view.ts';
import { TurnRecorder } from '../src/turn.ts';

/** The brand's terminal tones, typed wide (a brand file may leave them out). */
const TERMINAL = brand.terminal as BrandTerminal | undefined;

const tty = { isTTY: true };

describe('colour level', () => {
  it('respects NO_COLOR, FORCE_COLOR, pipes and the terminal', () => {
    expect(detectColorLevel({ NO_COLOR: '1', COLORTERM: 'truecolor' }, tty)).toBe(0);
    expect(detectColorLevel({ NO_COLOR: '', COLORTERM: 'truecolor', TERM: 'xterm' }, tty)).toBe(3);
    expect(detectColorLevel({ COLORTERM: 'truecolor' }, { isTTY: false })).toBe(0);
    expect(detectColorLevel({ FORCE_COLOR: '3' }, { isTTY: false })).toBe(3);
    expect(detectColorLevel({ FORCE_COLOR: '0', COLORTERM: 'truecolor' }, tty)).toBe(0);
    expect(detectColorLevel({ TERM: 'xterm-256color' }, tty, 'linux')).toBe(2);
    expect(detectColorLevel({ TERM: 'xterm' }, tty, 'linux')).toBe(1);
    expect(detectColorLevel({ TERM: 'dumb' }, tty, 'linux')).toBe(0);
  });

  it('takes the setting, then the terminal’s answer, then COLORFGBG; else the background is unknown', () => {
    expect(detectScheme({ COLORFGBG: '0;15' })).toBe('light');
    expect(detectScheme({ COLORFGBG: '15;0' })).toBe('dark');
    expect(detectScheme({})).toBe('unknown');
    expect(detectScheme({ COLORFGBG: 'default;default' })).toBe('unknown');
    expect(detectScheme({ COLORFGBG: '0;15' }, 'dark')).toBe('dark');
    // The terminal's own answer (OSC 11) wins over COLORFGBG, which a profile switch leaves stale.
    expect(detectScheme({ COLORFGBG: '0;15' }, 'auto', 'dark')).toBe('dark');
    expect(detectScheme({}, 'light', 'dark')).toBe('light');
  });

  it('paints the brand accent as truecolor, the nearest of 256, or of 16', () => {
    const accent = TERMINAL?.dark.accent ?? brand.color.accent.dark;
    const rgb = [1, 3, 5].map((at) => Number.parseInt(accent.slice(at, at + 2), 16)) as [number, number, number];
    expect(createPainter({ level: 3 }).paint('accent', 'x')).toBe(`\u001B[38;2;${rgb.join(';')}mx\u001B[39m`);
    expect(createPainter({ level: 2 }).paint('accent', 'x')).toBe(`\u001B[38;5;${String(nearest256(rgb))}mx\u001B[39m`);
    expect(createPainter({ level: 1 }).paint('accent', 'x')).toBe(`\u001B[${String(nearest16(rgb))}mx\u001B[39m`);
    expect(createPainter({ level: 0 }).paint('accent', 'x')).toBe('x');
    expect(createPainter({ level: 0, styled: true }).bold('x')).toBe('\u001B[1mx\u001B[22m');
    expect(nearest256([0, 0, 0])).toBe(16);
    expect(nearest256([128, 128, 128])).toBe(244);
  });
});

describe('markdown', () => {
  const plain = createPainter({ level: 0 });

  it('renders headings, lists, quotes, links, tables and code as text', () => {
    const text = renderMarkdown(
      '# Title\n\nSome **bold** and `code` and [a link](https://x.test).\n\n- one\n- [x] done\n\n> quoted\n\n| a | b |\n| - | - |\n| 1 | 22 |\n\n```ts\nconst a = 1;\n```',
      plain,
    );
    expect(text).toBe(
      [
        'Title',
        '',
        'Some bold and code and a link (https://x.test).',
        '',
        '▪ one\n▪ ■ done',
        '',
        '│ quoted',
        '',
        'a  b \n─  ──\n1  22',
        '',
        'ts\n  const a = 1;',
      ].join('\n'),
    );
  });

  it('highlights code with the brand’s syntax colours', () => {
    const painter = createPainter({ level: 3 });
    const text = renderMarkdown('```ts\nconst a = "x";\n```', painter);
    expect(text).toContain('\u001B[38;2;');
    expect(stripAnsi(text)).toBe('ts\n  const a = "x";');
  });

  it('renders an unfinished reply (an open fence) while it streams', () => {
    expect(renderMarkdown('Here:\n\n```js\nlet x', plain)).toBe('Here:\n\njs\n  let x');
  });

  it('prints raw HTML as the text it is', () => {
    expect(renderMarkdown('<b>hi</b>', plain)).toBe('<b>hi</b>');
  });
});

describe('part widgets', () => {
  const plain = createPainter({ level: 0 });
  const edit: FileEditPart = {
    type: 'file_edit',
    id: 'e1',
    path: 'src/math.ts',
    action: 'modify',
    baseHash: null,
    hunks: [
      {
        index: 0,
        decision: 'accepted',
        oldStart: 2,
        oldLines: 1,
        newStart: 2,
        newLines: 1,
        lines: ['-  return a - b;', '+  return a + b;'],
      },
    ],
    status: 'applied',
    summary: 'Fix add',
    resultHash: null,
  };

  it('shows an edit as ± Edit <path> +N −N over its numbered diff rows (filled at 24-bit, coloured lines below)', () => {
    expect(renderFileEdit(edit, plain)).toBe(
      '± Edit   src/math.ts  +1 −1\n  │ 2 −  return a - b;\n  │ 2 +  return a + b;',
    );
    // 24-bit on a known background: each diff row filled in its tint across the width, the line in the default ink.
    const coloured = renderFileEdit(edit, createPainter({ level: 3 }), 40).split('\n');
    for (const row of coloured.slice(1)) {
      expect(row).toContain('\u001B[48;2;');
      expect(visibleWidth(row)).toBe(40);
    }
    expect(stripAnsi(coloured[1] ?? '').trimEnd()).toBe('  │ 2 −  return a - b;');
    // 256 colours: no line fills (too coarse to tell an added line from a removed one); sign and line coloured.
    const at256 = renderFileEdit(edit, createPainter({ level: 2 }), 40).split('\n');
    for (const row of at256.slice(1)) expect(row).not.toContain('\u001B[48;');
    expect(at256[1]).toContain('\u001B[38;5;');
    expect(stripAnsi(at256[1] ?? '')).toBe('  │ 2 −  return a - b;');
    // An unknown background: nothing is filled at all.
    expect(renderFileEdit(edit, createPainter({ level: 3, scheme: 'unknown' }), 40)).not.toContain('\u001B[48;');
    expect(renderFileEdit({ ...edit, status: 'rejected' }, plain)).toContain('+1 −1 · rejected');
  });

  it('shows a test run as one row with the first failure, and the failures under it', () => {
    const run: TestRunPart = {
      type: 'test_run',
      id: 't1',
      runId: 'r1',
      command: 'pnpm test',
      status: 'failed',
      summary: { total: 3, passed: 2, failed: 1, skipped: 0, durationMs: 4 },
      failures: [{ fullName: 'add › adds', message: 'expected -1 to be 5', path: 'src/math.test.ts', line: 6 }],
    };
    expect(renderTestRun(run, plain)).toBe(
      '▪ Tested pnpm test ✕ 1 failed · expected -1 to be 5\n  ✕ add › adds · src/math.test.ts:6',
    );
  });

  const command: CommandPart = {
    type: 'command',
    id: 'c',
    command: 'ls',
    cwd: '.',
    streamId: 's',
    status: 'running',
    exitCode: null,
    output: '',
    durationMs: null,
  };

  it('shows a plan, a running command with its output tail, and tool calls as step rows', () => {
    expect(
      renderPart(
        {
          type: 'plan',
          id: 'p',
          todos: [
            { id: '1', content: 'Read', status: 'completed' },
            { id: '2', content: 'Fix', status: 'in_progress' },
            { id: '3', content: 'Test', status: 'pending' },
          ],
        },
        plain,
      ),
    ).toBe('▪ Plan\n  ■ Read\n  ▪ Fix\n  □ Test');
    expect(
      renderPart(command, plain, {
        liveOutput: Array.from({ length: 12 }, (_, i) => `line ${String(i)}`).join('\n'),
      }),
    ).toBe(
      `▪ Running ls …\n  │ … 4 more lines\n${Array.from({ length: 8 }, (_, i) => `  │ line ${String(i + 4)}`).join('\n')}`,
    );
    expect(renderPart({ type: 'tool_call', id: 't', name: 'fs.read', input: '{"path":"a.ts"}' }, plain)).toBe(
      '▪ Read   a.ts',
    );
    expect(
      renderPart({ type: 'tool_call', id: 't', name: 'fs.read', input: '{"path":"a.ts"}' }, plain, {
        result: { type: 'tool_result', toolCallId: 't', output: 'a.ts: not_found', isError: true },
      }),
    ).toBe('▪ Read   a.ts ✕ a.ts: not_found');
    expect(renderPart({ type: 'tool_call', id: 't', name: 'mystery', input: 'x' }, plain)).toBe('▪ mystery x');
    // A message the person sent while the reply ran, where the agent read it; one that did not land shows nothing.
    const steer = { type: 'steer', id: 's', text: 'say BANANA\nmore', sentAt: '2026-11-29T00:00:00.000Z' } as const;
    expect(renderPart({ ...steer, status: 'delivered', afterStep: 2, nextReplyId: null }, plain)).toContain(
      'say BANANA',
    );
    expect(renderPart({ ...steer, status: 'carried', afterStep: null, nextReplyId: 'r' }, plain)).toBe('');
  });

  it('draws a command and its test run in one row, with the line the host asked about', () => {
    const done: CommandPart = { ...command, command: 'pnpm test', status: 'succeeded', exitCode: 0, durationMs: 1200 };
    const test: TestRunPart = {
      type: 'test_run',
      id: 't',
      runId: 's',
      command: 'pnpm test',
      status: 'passed',
      summary: { total: 4, passed: 4, failed: 0, skipped: 0, durationMs: 4 },
      failures: [],
    };
    expect(renderPart(done, plain, { test, line: 'node --test' })).toBe('▪ Ran    node --test ✓ 4 passed');
    expect(renderPart(test, plain, { merged: true })).toBe('');
    expect(renderPart(done, plain)).toBe('▪ Ran    pnpm test ✓ 1.2s');
    expect(renderPart({ ...done, status: 'denied' }, plain)).toBe('▪ Run    pnpm test ✕ not run');
    expect(renderPart({ ...done, status: 'failed', exitCode: 2, output: 'boom\n' }, plain)).toBe(
      '▪ Ran    pnpm test ✕ exit 2 · 1.2s\n  │ boom',
    );
  });

  it('collapses thinking to one line, and counts a checkpoint’s files right', () => {
    expect(renderPart({ type: 'thinking', text: 'long thought', durationMs: 4_200 }, plain)).toBe('∴ Thought for 4 s');
    expect(renderPart({ type: 'thinking', text: '' }, plain)).toBe('∴ Thinking…');
    const checkpoint: CheckpointPart = {
      type: 'checkpoint',
      id: 'k',
      checkpointId: 'cp-1',
      label: 'Before',
      files: ['a.ts'],
      createdAt: '2026-01-01T00:00:00.000Z',
      restoredAt: null,
    };
    expect(renderPart(checkpoint, plain)).toBe('▪ Checkpoint "Before" · 1 file · /checkpoint restore cp-1 to undo');
    expect(renderPart({ ...checkpoint, files: ['a', 'b'] }, plain)).toContain('· 2 files ·');
  });
});

describe('the turn view', () => {
  const plain = createPainter({ level: 0 });

  it('marks items final as they finish, so the session prints them once and redraws only the rest', () => {
    const recorder = new TurnRecorder('fix it', 0);
    recorder.text('Looking.');
    expect(itemDone(recorder.snapshot, 0)).toBe(false);
    recorder.event({
      type: 'message.part',
      messageId: 'm',
      index: 0,
      part: { type: 'tool_call', id: 't', name: 'fs.read', input: '{"path":"a.ts"}' },
    });
    // Text is final once something follows it; a tool call once its result came.
    expect(itemDone(recorder.snapshot, 0)).toBe(true);
    expect(itemDone(recorder.snapshot, 1)).toBe(false);
    recorder.event({
      type: 'message.part',
      messageId: 'm',
      index: 1,
      part: { type: 'tool_result', toolCallId: 't', output: 'ok', isError: false },
    });
    expect(itemDone(recorder.snapshot, 1)).toBe(true);
    const running: CommandPart = {
      type: 'command',
      id: 'c',
      command: 'pnpm test',
      cwd: '.',
      streamId: 's',
      status: 'running',
      exitCode: null,
      output: '',
      durationMs: null,
    };
    recorder.event({ type: 'message.part', messageId: 'm', index: 2, part: running });
    recorder.ask({
      requestId: 'q',
      callId: 'k',
      tool: 'test.run',
      category: 'execute',
      target: 'node --test',
      sessionRule: 'node:*',
      options: ['allow_once', 'allow_session', 'deny'],
    });
    // Waiting for permission: not final, and drawn by the question rather than as a row.
    expect(itemDone(recorder.snapshot, 3)).toBe(false);
    expect(renderItem(recorder.snapshot, 3, plain)).toBeNull();
    recorder.answer(null);
    expect(renderItem(recorder.snapshot, 3, plain)?.text).toBe('▪ Running node --test …');
    recorder.event({
      type: 'message.part',
      messageId: 'm',
      index: 2,
      part: { ...running, status: 'succeeded', exitCode: 0, durationMs: 10 },
    });
    expect(itemDone(recorder.snapshot, 3)).toBe(true);
    expect(renderTurn(recorder.snapshot, plain).map((block) => block.text)).toEqual([
      'Looking.',
      '▪ Read   a.ts',
      '▪ Ran    node --test ✓ 0.0s',
    ]);
    recorder.end('stopped', null, 1);
    expect(turnText(recorder.snapshot, plain)).toBe('Looking.\n▪ Read   a.ts\n▪ Ran    node --test ✓ 0.0s\n\nStopped.');
  });

  it('measures and cuts styled text by its columns', () => {
    const painter = createPainter({ level: 3 });
    expect(visibleWidth(painter.paint('accent', 'abc'))).toBe(3);
    expect(visibleWidth('漢字')).toBe(4);
    expect(stripAnsi(truncate(painter.paint('accent', 'abcdef'), 4))).toBe('abc…');
  });
});
