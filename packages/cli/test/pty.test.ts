/**
 * A4h.1's real-terminal proof: the BUILT `cuck` (the one-file bundle `pnpm cli:build` makes) runs under a real
 * pseudo-terminal, not Ink's test renderer. util-linux `script` gives the child a controlling pty (so `isTTY` is true,
 * raw mode works and the line discipline turns Ctrl+C into SIGINT), the test sends keys down its stdin and reads the
 * bytes the terminal would have drawn.
 *
 * What it checks in that terminal: `doctor`'s exit codes (0 clean, 1 naming the failure), the TUI drawing its prompt and
 * answering `/help`, two Ctrl+C at an empty prompt exiting 0, Ctrl+D exiting 0, and Ctrl+C during a headless turn
 * exiting 130 (the turn hangs on a model endpoint that never answers). The mutant is a bundle whose prompt is not
 * drawn: the same wait must fail on it. Linux only: Windows has its own shard and macOS's `script` takes other flags.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stripAnsi } from '../src/terminal/colors.ts';
import { configureLocalEngine } from './local-engine-setup.ts';

const SCRIPT = '/usr/bin/script';
const available = process.platform === 'linux' && existsSync(SCRIPT);
const REPO = path.resolve(import.meta.dirname, '../../..');
const CTRL_C = '\u0003';
const CTRL_D = '\u0004';
const PROMPT = 'Ask, or /help';

interface Terminal {
  /** What the terminal showed so far, escape sequences removed. */
  screen(): string;
  send(keys: string): void;
  /** Resolves when the screen holds `text`; rejects (naming the screen) after `ms`. */
  waitFor(text: string, ms?: number): Promise<void>;
  /** The exit code of the program in the terminal (`script -e` passes it on). */
  exited: Promise<number>;
  readonly kill: () => void;
}

let root = '';
let bundle = '';
let mutant = '';
let stalled: Server;
let stalledUrl = '';
let requests = 0;

/** `args` run as `node <bundle> …` on a fresh 100x30 pty, with a private HOME, config, state and temp folder. */
function openTerminal(entry: string, args: readonly string[], extra: Record<string, string> = {}): Terminal {
  const home = path.join(root, `home-${String(Math.random()).slice(2)}`);
  const quoted = args.map((arg) => `'${arg.replaceAll("'", "'\\''")}'`).join(' ');
  const child = spawn(SCRIPT, ['-qefc', `stty cols 100 rows 30; exec node '${entry}' ${quoted}`, '/dev/null'], {
    cwd: root,
    env: {
      PATH: process.env['PATH'] ?? '',
      HOME: home,
      TMPDIR: root,
      TERM: 'xterm-256color',
      NO_COLOR: '1',
      CUCK_CONFIG_DIR: path.join(home, 'config'),
      CUCK_STATE_DIR: path.join(home, 'state'),
      // The app folder's engine (`--server local`): a private folder, its secret in a file, never the keychain; the
      // bundle in a temporary folder has no server tree beside it, so it is named.
      CUCK_APP_DIR: path.join(home, 'app'),
      CUCK_ENGINE_ROOT: path.join(REPO, 'server'),
      LOCAL_VAULT_STORE: 'file',
      ...extra,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let raw = '';
  child.stdout.on('data', (chunk: Buffer) => (raw += chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => (raw += chunk.toString('utf8')));
  child.stdin.on('error', () => undefined);
  const screen = () => stripAnsi(raw).replaceAll('\r', '');
  const exited = new Promise<number>((resolve) => {
    child.on('close', (code) => {
      resolve(code ?? -1);
    });
  });
  return {
    screen,
    send: (keys) => child.stdin.write(keys),
    waitFor: async (text, ms = 20_000) => {
      const deadline = Date.now() + ms;
      // The screen wraps at the terminal's width: a phrase can be broken across two lines.
      const flat = (value: string) => value.replace(/\s+/g, ' ');
      while (!flat(screen()).includes(flat(text))) {
        if (Date.now() > deadline) throw new Error(`"${text}" never appeared. The screen:\n${screen()}`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
    exited,
    kill: () => {
      child.kill('SIGKILL');
    },
  };
}

/** Runs to the end (killing it after `ms`), and answers its exit code and screen. */
async function runToEnd(args: readonly string[], ms = 30_000): Promise<{ code: number; screen: string }> {
  const terminal = openTerminal(bundle, args);
  const timer = setTimeout(terminal.kill, ms);
  try {
    return { code: await terminal.exited, screen: terminal.screen() };
  } finally {
    clearTimeout(timer);
  }
}

async function buildBundle(outdir: string): Promise<void> {
  const build = spawn(process.execPath, [path.join(REPO, 'packages/cli/build.ts'), '--outdir', outdir], {
    cwd: REPO,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  build.stdout.on('data', (chunk: Buffer) => (log += chunk.toString('utf8')));
  build.stderr.on('data', (chunk: Buffer) => (log += chunk.toString('utf8')));
  const code = await new Promise<number>((resolve) =>
    build.on('close', (c) => {
      resolve(c ?? -1);
    }),
  );
  if (code !== 0) throw new Error(`cli:build failed (${String(code)}):\n${log}`);
}

describe.skipIf(!available)('the built cuck in a real pseudo-terminal (A4h.1)', () => {
  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'cli-pty-'));
    const dist = path.join(root, 'dist');
    await buildBundle(dist);
    bundle = path.join(dist, 'cli.js');
    // The mutant: the same bundle with the prompt's placeholder text replaced, so a terminal never shows the prompt.
    const source = await readFile(bundle, 'utf8');
    expect(source).toContain(PROMPT);
    mutant = path.join(dist, 'cli-mutant.js');
    await writeFile(mutant, source.replaceAll(PROMPT, 'Nothing to see here'));
    // A model endpoint that takes the request and never answers: a turn that stays running until it is stopped. Only a
    // model call counts: since cc/night an engine also lists the vendor's models (GET /v1/models), and the engine this
    // test configures with did that before the CLI had even started, so Ctrl+C went to a terminal with no cuck in it.
    stalled = createServer((request) => {
      if (request.method === 'POST') requests += 1;
    });
    await new Promise<void>((resolve) => stalled.listen(0, '127.0.0.1', resolve));
    stalledUrl = `http://127.0.0.1:${String((stalled.address() as AddressInfo).port)}`;
  }, 180_000);

  afterAll(async () => {
    stalled.closeAllConnections();
    await new Promise((resolve) => stalled.close(resolve));
    if (root !== '') await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it('is a terminal for the program: doctor on a clean machine exits 0 with a ✓ per prerequisite', async () => {
    const { code, screen } = await runToEnd(['doctor', '--mock']);
    expect(code).toBe(0);
    expect(screen).toMatch(/✓ Node \d+/);
    expect(screen).toMatch(/0 problems/);
    expect(screen).not.toContain('✕');
  });

  it('doctor names the failing prerequisite and exits 1', async () => {
    const { code, screen } = await runToEnd(['doctor', '--mock', '--root', '/nonexistent/folder-for-pty']);
    expect(code).toBe(1);
    expect(screen).toContain('✕ Project folder /nonexistent/folder-for-pty not found');
  });

  it('draws the prompt, answers /help on the screen, and two Ctrl+C at an empty prompt exit 0', async () => {
    const terminal = openTerminal(bundle, ['--mock']);
    try {
      await terminal.waitFor(PROMPT);
      terminal.send('/help');
      await terminal.waitFor('/help');
      terminal.send('\r');
      await terminal.waitFor('Ctrl+D exits.');
      terminal.send(CTRL_C);
      await terminal.waitFor('Press Ctrl+C again to exit.');
      terminal.send(CTRL_C);
      expect(await terminal.exited).toBe(0);
    } finally {
      terminal.kill();
    }
  }, 60_000);

  it('Ctrl+D at an empty prompt exits 0', async () => {
    const terminal = openTerminal(bundle, ['--mock']);
    try {
      await terminal.waitFor(PROMPT);
      terminal.send(CTRL_D);
      expect(await terminal.exited).toBe(0);
    } finally {
      terminal.kill();
    }
  }, 60_000);

  it('Ctrl+C during a headless turn exits 130', async () => {
    const before = requests;
    const keyed = {
      ANTHROPIC_API_KEY: 'sk-test-key-not-real',
      ANTHROPIC_BASE_URL: stalledUrl,
      CUCK_APP_DIR: path.join(root, `app-${String(Math.random()).slice(2)}`),
    };
    // The app default pays with the environment's key (set once in Settings), on the folder the turn's engine uses.
    await configureLocalEngine(
      {
        PATH: process.env['PATH'],
        HOME: root,
        CUCK_STATE_DIR: path.join(root, 'state'),
        LOCAL_VAULT_STORE: 'file',
        ...keyed,
      },
      'anthropic',
    );
    const terminal = openTerminal(bundle, ['--server', 'local', '-p', 'say hi'], keyed);
    try {
      const deadline = Date.now() + 30_000;
      while (requests === before) {
        if (Date.now() > deadline)
          throw new Error(`the turn never reached the model. The screen:\n${terminal.screen()}`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      terminal.send(CTRL_C);
      expect(await terminal.exited).toBe(130);
    } finally {
      terminal.kill();
    }
  }, 60_000);

  it('MUTANT: a bundle that does not draw its prompt is caught by the same wait', async () => {
    const terminal = openTerminal(mutant, ['--mock']);
    try {
      await expect(terminal.waitFor(PROMPT, 3_000)).rejects.toThrow(/never appeared/);
    } finally {
      terminal.kill();
    }
  }, 30_000);
});
