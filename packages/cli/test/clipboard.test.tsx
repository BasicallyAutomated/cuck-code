/**
 * Copy in the terminal UI (A2.42): the OSC 52 bytes for a plain terminal, tmux (plain, then tmux's passthrough with
 * every ESC doubled) and screen; a text too long to copy is refused, not cut; Ctrl+Y copies the newest handed-back
 * command, else the newest reply, and says which. The bytes reaching a real tmux over a real SSH connection are
 * proven by scripts/verify/tui-clipboard.ts.
 */
import { render } from 'ink-testing-library';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HandBackPart } from '../../sdk/src/index.ts';
import { parseCliArgs } from '../src/args.ts';
import type { ExitCode } from '../src/exit.ts';
import { startRuntime, type Runtime } from '../src/runtime.ts';
import { createPainter } from '../src/terminal/colors.ts';
import { renderHandBack } from '../src/terminal/parts.ts';
import { App } from '../src/tui/App.tsx';
import { copyTarget, MAX_COPY_BYTES, osc52 } from '../src/tui/clipboard.ts';
import { PromptHistory } from '../src/tui/history.ts';
import type { TurnSnapshot } from '../src/turn.ts';
import { eventually, testEnv, type TestEnv } from './helpers.ts';

const ESC = '\u001b';
const BEL = '\u0007';
const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

const HAND_BACK: HandBackPart = {
  type: 'hand_back',
  id: 'hb-1',
  kind: 'run',
  command: 'pnpm test -- --run',
  cwd: null,
  sessionId: 's-1',
  refusal: { ruleId: 'mode.plan', rule: 'Plan reads and plans; it changes nothing except the plan.' },
  argsHash: '3931baab2ec8246b5476fd076bf92e042964324dbb051d5345c3d601b267efe4',
  status: 'offered',
  result: null,
  createdAt: '2026-11-16T09:00:00.000Z',
  ranAt: null,
};

const snapshot = (text: string, parts: TurnSnapshot['parts'] = []): TurnSnapshot => ({
  prompt: 'p',
  items: [],
  parts,
  text,
  liveOutput: '',
  steps: 0,
  status: 'running',
  error: null,
  usage: null,
  message: null,
  permissionNeeded: null,
  asking: null,
  askingIndex: null,
  commandLines: {},
  startedAt: 0,
  endedAt: null,
});

describe('osc52', () => {
  it('writes the plain sequence outside a multiplexer', () => {
    expect(osc52('héllo', {})).toBe(`${ESC}]52;c;${b64('héllo')}${BEL}`);
  });
  it('inside tmux: the plain sequence, then tmux passthrough with every ESC doubled', () => {
    const plain = `${ESC}]52;c;${b64('x')}${BEL}`;
    expect(osc52('x', { TMUX: '/tmp/tmux-1000/default,1,0' })).toBe(
      `${plain}${ESC}Ptmux;${ESC}${ESC}]52;c;${b64('x')}${BEL}${ESC}\\`,
    );
  });
  it('inside screen: wrapped in a DCS', () => {
    expect(osc52('x', { STY: '123.pts-0.host' })).toBe(`${ESC}P${ESC}]52;c;${b64('x')}${BEL}${ESC}\\`);
  });
  it('refuses a text too long for a terminal to take, rather than cutting it', () => {
    expect(osc52('a'.repeat(MAX_COPY_BYTES + 1), {})).toBeNull();
  });
});

describe('copyTarget', () => {
  it('takes the newest handed-back command over any reply text', () => {
    const older = snapshot('old reply', [{ ...HAND_BACK, command: 'pnpm lint' }]);
    const newer = snapshot('new reply', [HAND_BACK]);
    expect(copyTarget([older, newer])).toEqual({ kind: 'command', text: 'pnpm test -- --run' });
    expect(copyTarget([snapshot('just text')])).toEqual({ kind: 'reply', text: 'just text' });
    expect(copyTarget([])).toBeNull();
  });
});

describe('a hand-back in the terminal', () => {
  it('names the refusing rule and its words, the exact command, and Ctrl+Y', () => {
    const text = renderHandBack(HAND_BACK, createPainter({ level: 0 }));
    expect(text).toContain('refused by mode.plan: Plan reads and plans');
    expect(text).toContain('$ pnpm test -- --run');
    expect(text).toContain('Ctrl+Y');
  });
});

let env: TestEnv | null = null;
let runtime: Runtime | null = null;
let unmount: (() => void) | null = null;
afterEach(async () => {
  unmount?.();
  unmount = null;
  await runtime?.dispose();
  runtime = null;
  await env?.dispose();
  env = null;
}, 60_000);

describe('Ctrl+Y in the interactive session', () => {
  it('writes the clipboard escape for the last reply and says so; with nothing yet, says that', async () => {
    env = await testEnv();
    const parsed = parseCliArgs(['--mock']);
    if (parsed.kind !== 'run') throw new Error('expected a run');
    runtime = await startRuntime(parsed.options, { env: env.env, cwd: env.dir, confirm: null, latencyScale: 0 });
    env.cleanup.push(runtime.root);
    const written: string[] = [];
    const app = render(
      <App
        runtime={runtime}
        painter={createPainter({ level: 0 })}
        history={new PromptHistory()}
        initialPrompt={null}
        onExit={vi.fn<(code: ExitCode) => void>()}
        exitWindowMs={60_000}
        clipboard={{ write: (bytes) => written.push(bytes), env: { TMUX: '/tmp/tmux-1000/default,1,0' } }}
      />,
    );
    unmount = () => {
      app.unmount();
    };
    const output = () => app.frames.join('\n');
    const pause = () => new Promise((resolve) => setTimeout(resolve, 50));
    await eventually(() => {
      expect(app.lastFrame() ?? '').toContain('Ask, or /help');
    });
    await pause();
    app.stdin.write('\u0019');
    await eventually(() => {
      expect(output()).toContain('Nothing to copy yet');
    });
    expect(written).toEqual([]);
    const type = async (text: string) => {
      await pause();
      app.stdin.write(text);
      await pause();
    };
    // The mock server's sample turn (as tests/tui.test.tsx drives it): allow the edit, then the command.
    await type('fix the failing test');
    await type('\r');
    await eventually(() => {
      expect(app.lastFrame() ?? '').toContain('ALLOW EDIT');
    });
    await type('\r');
    await eventually(() => {
      expect(app.lastFrame() ?? '').toContain('ALLOW COMMAND');
    });
    await type('2');
    await eventually(() => {
      expect(output()).toContain('All tests pass now.');
    }, 30_000);
    await eventually(() => {
      expect(app.lastFrame() ?? '').not.toContain('Working…');
    });
    await pause();
    app.stdin.write('\u0019');
    await eventually(() => {
      expect(output()).toContain('Copied the last reply to the clipboard.');
    });
    expect(written).toHaveLength(1);
    expect(written[0]?.startsWith(`${ESC}]52;c;`)).toBe(true);
    expect(written[0]).toContain(`${ESC}Ptmux;`);
  }, 60_000);
});
