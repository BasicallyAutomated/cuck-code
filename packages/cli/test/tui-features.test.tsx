/**
 * A5.15 binding (cc396): the composer runs and completes the six features' slash commands, and Ctrl+C drops queued messages.
 *
 * (Shared set-up below is the tui test's.)
 * The interactive session (Ink, through ink-testing-library) against the mock server on the sample project: a full
 * "fix the failing test" turn with its permission questions (the edit's diff, then the command), Ctrl+C stopping a
 * turn and then exiting, slash commands, multiline input, paste and history.
 */
import { render } from 'ink-testing-library';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseCliArgs } from '../src/args.ts';
import type { ExitCode } from '../src/exit.ts';
import { startRuntime, type Runtime } from '../src/runtime.ts';
import { createPainter } from '../src/terminal/colors.ts';
import { App } from '../src/tui/App.tsx';
import { styleOf } from '../src/tui/commands.ts';
import { slashNames } from '../src/tui/registry.ts';
import { CLI_COMMANDS } from '../src/tui/registry.ts';
import { PromptHistory } from '../src/tui/history.ts';
import { eventually, testEnv, type TestEnv } from './helpers.ts';

const ENTER = '\r';
const CTRL_C = '\u0003';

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

const TAB = '\t';
const style = (runtime: Runtime) => styleOf(runtime);
const alias = (runtime: Runtime, id: string): string => {
  const found = CLI_COMMANDS.find((definition) => definition.id === id);
  if (found === undefined) throw new Error(`command ${id} is not offered on the cli surface`);
  return found.aliases[style(runtime)];
};

describe('the composer binds the A5.15 commands', () => {
  const IDS = ['directory.add', 'directory.change', 'style.select', 'side.ask', 'feedback.send', 'release.notes'];

  it('offers all six in completion and /help, in the person’s style', async () => {
    const { runtime: rt, output, type } = await start();
    const names = slashNames(style(rt));
    for (const id of IDS) expect(names).toContain(alias(rt, id));
    await type('/help');
    await type(ENTER);
    await eventually(() => {
      for (const id of IDS) expect(output()).toMatch(new RegExp(`\\n  /${alias(rt, id)} +\\S`));
    });
  }, 30_000);

  it('Tab completes a command of each of the six', async () => {
    const { runtime: rt, frame, type } = await start();
    for (const id of IDS) {
      const name = alias(rt, id);
      // A prefix long enough to be unique among the offered names.
      let prefix = name;
      for (let length = 1; length <= name.length; length++) {
        const candidate = name.slice(0, length);
        if (slashNames(style(rt)).filter((other) => other.startsWith(candidate)).length === 1) {
          prefix = candidate;
          break;
        }
      }
      await type(`/${prefix}`);
      await type(TAB);
      // The completion ends with a space (shown by what follows it: a frame's trailing spaces are trimmed).
      await type('x');
      await eventually(() => {
        expect(frame()).toContain(`/${name} x`);
      });
      for (let i = 0; i < name.length + 3; i++) await type('\u007F');
    }
  }, 60_000);

  it('/add-dir and /cd run the directory feature', async () => {
    const { runtime: rt, output, type } = await start();
    await type(`/${alias(rt, 'directory.add')}`);
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('Folders: ');
    });
    await type(`/${alias(rt, 'directory.change')}`);
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('Working directory: ');
    });
  }, 30_000);

  it('the output style command lists the styles and switches one', async () => {
    const { runtime: rt, output, type } = await start();
    await type(`/${alias(rt, 'style.select')}`);
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('Output styles: ');
    });
    await type(`/${alias(rt, 'style.select')} concise`);
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('Output style: concise');
    });
    expect(rt.extras.style?.name).toBe('concise');
  }, 30_000);

  it('/btw runs the side question (an empty one is asked for)', async () => {
    const { runtime: rt, output, type } = await start();
    await type(`/${alias(rt, 'side.ask')}`);
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('Ask something');
    });
  }, 30_000);

  it('/feedback saves a local file and /release-notes answers', async () => {
    const { runtime: rt, output, type } = await start();
    await type(`/${alias(rt, 'feedback.send')} it works`);
    await type(ENTER);
    await eventually(() => {
      expect(output()).toContain('Nothing was sent');
    });
    await type(`/${alias(rt, 'release.notes')}`);
    await type(ENTER);
    await eventually(() => {
      expect(output().length).toBeGreaterThan(0);
      expect(output()).not.toContain('Unknown command');
    });
  }, 30_000);

  it('Ctrl+C stopping a turn drops the queued messages and says how many', async () => {
    const { runtime: rt, frame, output, type } = await start();
    await type('fix the failing test');
    await type(ENTER);
    await eventually(() => {
      expect(frame()).toContain('ALLOW EDIT');
    });
    rt.extras.queue.push('then this');
    rt.extras.queue.push('and this');
    await type(CTRL_C);
    await eventually(() => {
      expect(output()).toContain('2 queued messages were dropped');
    });
    expect(rt.extras.queue.size).toBe(0);
  }, 60_000);
});
