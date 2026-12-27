/**
 * The interactive session (Ink, through ink-testing-library) against the mock server on the sample project: a full
 * "fix the failing test" turn with its permission questions (the edit's diff, then the command), Ctrl+C stopping a
 * turn and then exiting, slash commands, multiline input, paste and history.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { render } from 'ink-testing-library';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCliArgs } from '../src/args.ts';
import type { ExitCode } from '../src/exit.ts';
import { startRuntime, type Runtime } from '../src/runtime.ts';
import { createPainter } from '../src/terminal/colors.ts';
import { App } from '../src/tui/App.tsx';
import { PromptHistory } from '../src/tui/history.ts';
import { eventually, testEnv, type TestEnv } from './helpers.ts';

const ENTER = '\r';
const CTRL_C = '\u0003';
const UP = '\u001B[A';

let env: TestEnv | null = null;
let runtime: Runtime | null = null;
let cleanupRender: (() => void) | null = null;
afterEach(async () => {
  cleanupRender?.();
  cleanupRender = null;
  await runtime?.dispose();
  runtime = null;
  await env?.dispose();
  env = null;
}, 60_000);

async function start(argv: readonly string[] = [], history = new PromptHistory()) {
  env = await testEnv();
  const parsed = parseCliArgs(['--mock', ...argv]);
  if (parsed.kind !== 'run') throw new Error('expected a run');
  runtime = await startRuntime(parsed.options, { env: env.env, cwd: env.dir, confirm: null, latencyScale: 0 });
  env.cleanup.push(runtime.root);
  const onExit = vi.fn<(code: ExitCode) => void>();
  const app = render(
    <App
      runtime={runtime}
      painter={createPainter({ level: 0 })}
      history={history}
      initialPrompt={null}
      onExit={onExit}
      exitWindowMs={60_000}
    />,
  );
  cleanupRender = () => {
    app.unmount();
  };
  const frame = () => app.lastFrame() ?? '';
  /** Everything rendered so far (the scrollback is printed once, then only the live part redraws). */
  const output = () => app.frames.join('\n');
  // A key right after a frame could beat the effect that subscribes the new component to stdin: give it a moment.
  const pause = () => new Promise((resolve) => setTimeout(resolve, 50));
  const type = async (text: string) => {
    await pause();
    app.stdin.write(text);
    await pause();
  };
  const live = runtime;
  return { app, frame, output, type, onExit, runtime: live };
}

describe('the interactive session', () => {
  it('runs a turn: streams the reply, asks before the edit (with its diff) and the command, shows the results', async () => {
    const { frame, output, type, runtime: rt } = await start();
    await eventually(() => {
      expect(frame()).toContain('Ask, or /help');
    });
    expect(frame()).toContain('Ask first');
    await eventually(() => {
      expect(output()).toMatch(/<●> \S.* · project \S+ · server mock · /);
    });
    expect(output()).toContain('Type a task, or /help.');
    await type('fix the failing test');
    await type(ENTER);
    await eventually(() => {
      expect(frame()).toContain('ALLOW EDIT');
    });
    // The edit's own panel shows the diff (numbered), once; the question names the answers and the mode.
    expect(frame().match(/│ \d+ \+ {2}return a \+ b;/g)).toHaveLength(1);
    expect(frame()).toContain('[y] once  [a] for this session (every edit)  [n] no  (Ask first mode)');
    expect(frame()).toContain('Answer the question above');
    await type(ENTER);
    await eventually(() => {
      expect(frame()).toContain('ALLOW COMMAND');
    });
    // The command waiting for permission is not also shown as "running".
    expect(frame()).not.toContain('Running');
    await type('a');
    await eventually(() => {
      expect(output()).toContain('All tests pass now.');
    }, 30_000);
    await eventually(() => {
      expect(frame()).not.toContain('Working…');
    });
    const all = output();
    expect(all).toContain('▪ Plan');
    expect(all).toContain('▪ Read   src/math.test.ts');
    expect(all).toContain('± Edit   src/math.ts  +1 −1');
    expect(all).not.toContain('Allowed once');
    // The command row names the line the host asked about, and its test result, on one row.
    expect(all).toMatch(/▪ Allowed for this session: node\S*\n▪ Ran {4}node [\s\S]*? ✓ 4 passed/);
    expect(all).toContain('Checkpoint "Before fixing add" · 1 file ·');
    expect(await readFile(path.join(rt.root, 'src/math.ts'), 'utf8')).toContain('return a + b;');
  }, 60_000);

  it('Ctrl+C stops the turn at a question (nothing written), then twice at an empty prompt exits', async () => {
    const { frame, output, type, onExit, runtime: rt } = await start();
    await type('fix the failing test');
    await type(ENTER);
    await eventually(() => {
      expect(frame()).toContain('ALLOW EDIT');
    });
    await type(CTRL_C);
    await eventually(() => {
      expect(output()).toContain('Stopped.');
    });
    expect(await readFile(path.join(rt.root, 'src/math.ts'), 'utf8')).toContain('return a - b;');
    await eventually(() => {
      expect(frame()).toContain('Ask, or /help');
    });
    await type(CTRL_C);
    await eventually(() => {
      expect(frame()).toContain('Press Ctrl+C again to exit.');
    });
    expect(onExit).not.toHaveBeenCalled();
    await type(CTRL_C);
    await eventually(() => {
      expect(onExit).toHaveBeenCalledWith(0);
    });
  }, 60_000);

  it('Ctrl+C with text in the prompt clears it first', async () => {
    const { frame, type, onExit } = await start();
    await type('half a thought');
    await eventually(() => {
      expect(frame()).toContain('half a thought');
    });
    await type(CTRL_C);
    await eventually(() => {
      expect(frame()).not.toContain('half a thought');
    });
    expect(onExit).not.toHaveBeenCalled();
  });

  it('answers slash commands: /help, /mode, /model, /checkpoint, unknown ones', async () => {
    const { frame, output, type } = await start();
    await type('/help');
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('Commands:');
      expect(output()).toContain('  /help');
    });
    await type('/mode plan');
    await type(ENTER);
    await eventually(() => {
      expect(frame()).toContain('MODE Plan   ');
    });
    await type('/model');
    await type(ENTER);
    await eventually(() => {
      expect(output()).toMatch(/Models: .+\. Current: /);
    });
    await type('/checkpoint');
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('No checkpoint yet in this session.');
    });
    await type('/checkpoint save first');
    await type(ENTER);
    await eventually(() => {
      expect(output()).toMatch(/Saved checkpoint cp-\S+ \(0 files\)/);
    });
    await type('/nope');
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('Unknown command /nope');
    });
  }, 30_000);

  it('/effort rides the next message; a # line goes into CLAUDE.md and is not sent (A2.17)', async () => {
    const { frame, output, type, runtime: rt } = await start();
    const sends = vi.spyOn(rt.connection.client.api, 'sendCodeMessage');
    await type('/effort extreme');
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('Effort is one of low, medium, high, max or default.');
    });
    await type('/effort high');
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('Effort: high (from the next message).');
    });
    await type('# run the tests before you say done');
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('Created CLAUDE.md with your note.');
    });
    expect(sends).not.toHaveBeenCalled();
    expect(await readFile(path.join(rt.root, 'CLAUDE.md'), 'utf8')).toBe('- run the tests before you say done\n');
    await type('#local my notes');
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('Created CLAUDE.local.md with your note.');
    });
    await type('what does this project do?');
    await type(ENTER);
    await eventually(() => {
      expect(sends).toHaveBeenCalledTimes(1);
    });
    expect(sends.mock.calls[0]?.[1]).toMatchObject({ effort: 'high' });
    await eventually(() => {
      expect(frame()).not.toContain('Working…');
    }, 30_000);
  }, 60_000);

  it('/mode bypass is refused without --allow-bypass', async () => {
    const { output, type, frame } = await start();
    await type('/mode bypass');
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('Bypass needs --allow-bypass');
    });
    expect(frame()).toContain('Ask first');
  });

  it('takes multiline input (a trailing backslash) and pastes, and recalls history with ↑', async () => {
    const history = new PromptHistory(['explain src/format.ts']);
    const { frame, type } = await start([], history);
    await type('first line\\');
    await type(ENTER);
    await type('second');
    await eventually(() => {
      expect(frame()).toMatch(/first line[^\n]*\n[^\n]*second/);
    });
    await type(CTRL_C);
    await type('\u001B[200~pasted\nblock\u001B[201~');
    await eventually(() => {
      expect(frame()).toMatch(/pasted[^\n]*\n[^\n]*block/);
    });
    await type(CTRL_C);
    await type(UP);
    await eventually(() => {
      expect(frame()).toContain('explain src/format.ts');
    });
  });
});
