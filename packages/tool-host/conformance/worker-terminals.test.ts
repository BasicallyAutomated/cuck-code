/**
 * Terminals on the worker wire (protocol 1.3 `tty.open` / `tty.input` / `tty.resize` / `tty.output` / `tty.exit`,
 * A3.6), between the hub's `WorkerLink` and the Node worker side. The shell here is a real `/bin/sh` on this machine
 * over pipes (what a Direct session's terminal is; in a sandbox the runner's TTY exec takes its place:
 * packages/cli/src/worker/terminals.ts, proven on the disposable VM by server/features/machines/placement-target.test.ts).
 *
 *  - a command typed in comes back, a resize reaches the terminal, `exit 3` ends it with 3;
 *  - the CONNECTION drops repeatedly while a shell prints 300 numbered lines: every line arrives once and in order
 *    (the worker keeps the terminal and its log, the hub asks from its offset after each reconnect);
 *  - over a slow link with output in flight at the cut, the raw frames the hub receives really overlap and really
 *    carry what was printed during the outage (negative controls: concatenating the frames as they come shows
 *    duplicates, and the outage's lines came only through the resume), while what the hub DELIVERS is exact;
 *  - the session's end closes its terminals on both sides, a worker without a handler refuses with a reason, and a
 *    worker that does not announce the frames is never sent one.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeToolHost } from '../src/node/index.ts';
import { FRAMES_ADDED_IN_1_3, type PeerProtocol } from '../src/protocol/negotiate.ts';
import { TTY_DATA_MAX, TTY_FRAMES } from '../src/protocol/worker-frames.ts';
import { memoryJournal, WorkerLink, WorkerSide, workerSocketPair, type WorkerSocket } from '../src/wire/worker.ts';
import type { TerminalEvents, TerminalProcess, WorkerTerminal } from '../src/wire/worker-terminals.ts';
import { HubTerminals, ttyPieces } from '../src/wire/worker-terminals.ts';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const ALL: PeerProtocol = { protocol: '1.3', frames: [...FRAMES_ADDED_IN_1_3] };
const posix = process.platform !== 'win32';

/** A real shell over pipes (a Direct worker terminal's shape), its resizes recorded. */
function shellProcess(events: TerminalEvents, resizes: [number, number][]): TerminalProcess {
  const child = spawn('/bin/sh', [], {
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: true,
    env: { PATH: '/usr/bin:/bin' },
  });
  const decoder = new TextDecoder();
  const forward = (chunk: Buffer): void => {
    const text = decoder.decode(chunk, { stream: true });
    if (text !== '') events.data(text);
  };
  child.stdout.on('data', forward);
  child.stderr.on('data', forward);
  child.stdin.on('error', () => undefined);
  child.once('close', (code) => {
    events.exit(code);
  });
  return {
    shell: '/bin/sh',
    write: (data) => child.stdin.write(data.replace(/\r(?!\n)/g, '\n')),
    resize: (cols, rows) => resizes.push([cols, rows]),
    close: () => {
      if (child.pid !== undefined && child.exitCode === null) process.kill(-child.pid, 'SIGHUP');
    },
  };
}

/** A process the test drives itself: it prints what `print` is given and exits on `exit`. */
interface Scripted {
  readonly print: (data: string) => void;
  readonly exit: (code: number | null) => void;
  readonly typed: string[];
}

interface Rig {
  readonly link: WorkerLink;
  readonly side: WorkerSide;
  readonly root: string;
  /** Cuts the current connection (both ends see it close) and, unless `stay`, reconnects with a fresh pair. */
  readonly cut: (stay?: boolean) => void;
  readonly reconnect: () => void;
  /** Every text frame the hub's end received, in order (the raw wire, for the negative controls). */
  readonly raw: Record<string, unknown>[];
  readonly resizes: [number, number][];
  readonly scripted: () => Scripted;
}

async function rig(
  options: {
    readonly peer?: PeerProtocol;
    readonly handler?: 'shell' | 'scripted' | 'none';
    readonly bytesPerMs?: number;
  } = {},
): Promise<Rig> {
  const root = await mkdtemp(path.join(tmpdir(), 'cc-tty-wire-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const resizes: [number, number][] = [];
  let scripted: Scripted | null = null;
  const handler = options.handler ?? 'shell';
  const side = await WorkerSide.start({
    journal: memoryJournal(),
    createHost: (open) => createNodeToolHost({ root: open.root, env: process.env, permissions: { mode: 'plan' } }),
    ...(handler === 'none'
      ? {}
      : {
          onTerminal: (_order, _open, events) => {
            if (handler === 'shell') return Promise.resolve(shellProcess(events, resizes));
            const typed: string[] = [];
            scripted = {
              print: (data) => {
                events.data(data);
              },
              exit: (code) => {
                events.exit(code);
              },
              typed,
            };
            return Promise.resolve({
              shell: 'scripted',
              write: (data) => typed.push(data),
              resize: (cols, rows) => resizes.push([cols, rows]),
              close: () => {
                events.exit(129);
              },
            });
          },
        }),
  });
  const link = new WorkerLink({ maxFrameBytes: 4096 });
  const peer = options.peer ?? ALL;
  const raw: Record<string, unknown>[] = [];
  let current = workerSocketPair(options.bytesPerMs === undefined ? {} : { bytesPerMs: options.bytesPerMs });
  const recording = (socket: WorkerSocket): WorkerSocket => ({
    ...socket,
    onText: (listener) => {
      socket.onText((text) => {
        raw.push(JSON.parse(text) as Record<string, unknown>);
        listener(text);
      });
    },
  });
  const attach = (): void => {
    link.attach(recording(current[0]), peer);
    side.attach(current[1]);
  };
  attach();
  await link.openSession('s1', root, 'plan');
  await link.openSession('n1', root, 'plan');
  cleanups.push(async () => {
    await side.close();
    link.close();
  });
  const reconnect = (): void => {
    current = workerSocketPair(options.bytesPerMs === undefined ? {} : { bytesPerMs: options.bytesPerMs });
    attach();
  };
  return {
    link,
    side,
    root,
    raw,
    resizes,
    cut: (stay = false) => {
      current.sever();
      if (!stay) setTimeout(reconnect, 5);
    },
    reconnect,
    scripted: () => {
      if (scripted === null) throw new Error('no scripted terminal yet');
      return scripted;
    },
  };
}

const until = async (condition: () => boolean, what: string, ms = 10_000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

function follow(terminal: WorkerTerminal): {
  text: () => string;
  exit: Promise<{ code: number | null; error: string | null }>;
} {
  let text = '';
  terminal.onOutput((data) => (text += data));
  const exit = new Promise<{ code: number | null; error: string | null }>((resolve) => {
    terminal.onExit((code, error) => {
      resolve({ code, error });
    });
  });
  return { text: () => text, exit };
}

function open(link: WorkerLink, cols = 80, rows = 24): WorkerTerminal {
  const opened = link.openTerminal('s1', { cols, rows });
  if (opened.terminal === null) throw new Error(opened.refused);
  return opened.terminal;
}

describe.skipIf(!posix)('protocol 1.3 terminals on the worker wire (A3.6)', { timeout: 60_000 }, () => {
  it('a typed command comes back, a resize reaches the terminal, and `exit 3` ends it with 3', async () => {
    const { link, side, resizes } = await rig();
    const terminal = open(link);
    const out = follow(terminal);
    await terminal.ready;
    expect(side.openTerminals).toBe(1);
    terminal.input('echo hello-$((6*7))\r');
    await until(() => out.text().includes('hello-42'), 'the echo');
    terminal.resize(120, 40);
    await until(() => resizes.length === 1, 'the resize');
    expect(resizes).toEqual([[120, 40]]);
    terminal.input('exit 3\r');
    expect(await out.exit).toEqual({ code: 3, error: null });
    await until(() => side.openTerminals === 0, 'the worker to forget it');
    expect(link.openTerminals).toBe(0);
  });

  it('the connection drops again and again while 300 lines print: each arrives once, in order', async () => {
    const { link, cut } = await rig();
    const terminal = open(link);
    const out = follow(terminal);
    await terminal.ready;
    terminal.input('i=1; while [ $i -le 300 ]; do echo line-$i; i=$((i+1)); sleep 0.004; done; echo all-done\r');
    let cuts = 0;
    const cutter = setInterval(() => {
      cuts += 1;
      cut();
    }, 120);
    try {
      await until(() => out.text().includes('all-done'), 'every line', 40_000);
    } finally {
      clearInterval(cutter);
    }
    expect(cuts).toBeGreaterThan(5);
    const lines = out
      .text()
      .split(/\r?\n/)
      .filter((line) => line.startsWith('line-'));
    expect(lines).toEqual(Array.from({ length: 300 }, (_, i) => `line-${String(i + 1)}`));
    // The terminal outlived every cut: the same shell answers.
    await until(() => link.connected, 'the link back');
    terminal.input('echo still-$((1+1))\r');
    await until(() => out.text().includes('still-2'), 'the same shell');
    expect(await terminal.close()).not.toBeUndefined();
  });

  it('over a slow link, the raw frames overlap and the outage’s output arrives only through the resume; delivered output is exact', async () => {
    // 64 bytes a millisecond: 60 KiB of output is still on the wire when the link is cut.
    const { link, cut, reconnect, raw, scripted, side } = await rig({ handler: 'scripted', bytesPerMs: 64 });
    const terminal = open(link);
    const out = follow(terminal);
    await terminal.ready;
    const expected: string[] = [];
    const say = (text: string): void => {
      expected.push(text);
      scripted().print(text);
    };
    for (let i = 0; i < 600; i += 1) say(`before-${String(i).padStart(4, '0')} ${'x'.repeat(90)}\n`);
    await new Promise((resolve) => setTimeout(resolve, 150));
    cut(true);
    await until(() => !link.connected, 'the cut');
    const atCut = terminal.offset;
    const rawAtCut = raw.length;
    for (let i = 0; i < 50; i += 1) say(`during-${String(i)}\n`);
    reconnect();
    await until(() => link.connected, 'the reconnect');
    for (let i = 0; i < 20; i += 1) say(`after-${String(i)}\n`);
    scripted().exit(0);
    expect(await out.exit).toEqual({ code: 0, error: null });
    expect(out.text()).toBe(expected.join(''));
    expect(side.openTerminals).toBe(0);

    const outputs = raw.filter((frame) => frame['type'] === 'tty.output') as {
      offset: number;
      data: string;
    }[];
    // Negative control 1: the frames as they came overlap, so a hub that did not trim by offset would show lines twice.
    const naive = outputs.map((frame) => frame.data).join('');
    expect(naive.length).toBeGreaterThan(expected.join('').length);
    // Negative control 2: the outage's lines reached the hub only in frames that answer its resume (a `tty.open`
    // with `from`, sent after the reconnect), never live, so a hub that did not ask from its offset would lose them.
    const resumedFrom = outputs.findIndex((frame) => frame.data.includes('during-0'));
    expect(resumedFrom).toBeGreaterThan(0);
    const sentOnTheNewSocket = raw.indexOf(outputs[resumedFrom] as Record<string, unknown>);
    const resumeIndex = raw.findIndex((frame, at) => at < sentOnTheNewSocket && frame['type'] === 'resume' && at > 0);
    expect(resumeIndex).toBeGreaterThan(0);
    // ... and exactly once: the worker queued nothing while its socket was down (it waits for the hub's `from`).
    expect(outputs.filter((frame) => frame.data.includes('during-0'))).toHaveLength(1);
    // Negative control 3: after the reconnect nothing the hub already had before the cut is sent again (the worker
    // replays from the hub's offset, not from the start).
    const afterCut = raw.slice(rawAtCut).filter((frame) => frame['type'] === 'tty.output') as typeof outputs;
    expect(afterCut.length).toBeGreaterThan(0);
    expect(afterCut.every((frame) => frame.offset + frame.data.length > atCut || frame.data === '')).toBe(true);
  });

  it('typing before the shell exists is kept in order; a long paste goes in pieces that each fit a frame', async () => {
    const { link, scripted } = await rig({ handler: 'scripted' });
    const terminal = open(link);
    terminal.input('first ');
    const paste = 'y'.repeat(TTY_DATA_MAX * 2 + 17);
    terminal.input(paste);
    await terminal.ready;
    await until(() => scripted().typed.join('').length === 6 + paste.length, 'every key');
    expect(scripted().typed.join('')).toBe(`first ${paste}`);
    expect(ttyPieces(`a${'\u{1F600}'.repeat(TTY_DATA_MAX)}`).every((piece) => piece.length <= TTY_DATA_MAX)).toBe(true);
    // A surrogate pair is never split between two pieces.
    for (const piece of ttyPieces(`a${'\u{1F600}'.repeat(TTY_DATA_MAX)}`))
      expect(/[\uD800-\uDBFF]$/.test(piece)).toBe(false);
  });

  it('closing a terminal hangs its shell up on the worker and answers its exit; a neighbour’s terminal goes on', async () => {
    const { link, side } = await rig();
    const terminal = open(link);
    const out = follow(terminal);
    const neighbour = link.openTerminal('n1', { cols: 80, rows: 24 }).terminal;
    if (neighbour === null) throw new Error('refused');
    const beside = follow(neighbour);
    await Promise.all([terminal.ready, neighbour.ready]);
    expect(side.openTerminals).toBe(2);
    const code = await terminal.close();
    // SIGHUP: the shell reports no exit code (null) or the signal's 129, never a hang.
    expect(code === null || code === 129).toBe(true);
    expect((await out.exit).error).toBeNull();
    await until(() => side.openTerminals === 1, 'the worker to close it');
    neighbour.input('echo beside\r');
    await until(() => beside.text().includes('beside'), 'the neighbour');
  });

  it('a session that ends takes its terminal with it', async () => {
    const { link, side, root } = await rig();
    const session = await link.openSession('s9', root, 'plan');
    const opened = link.openTerminal('s9', { cols: 80, rows: 24 });
    if (opened.terminal === null) throw new Error(opened.refused);
    const out = follow(opened.terminal);
    await opened.terminal.ready;
    session.end('done');
    expect(await out.exit).toEqual({ code: null, error: 'the session ended' });
    await until(() => side.openTerminals === 0, 'the worker to close it');
  });

  it('a worker without a terminal handler refuses with a reason and keeps the session', async () => {
    const { link } = await rig({ handler: 'none' });
    const terminal = open(link);
    await expect(terminal.ready).rejects.toThrow(/runs no terminals/);
    const session = link.sessionIds.includes('s1');
    expect(session).toBe(true);
  });

  it('a 1.3 worker that does not announce the terminal frames is never sent one', async () => {
    const without = FRAMES_ADDED_IN_1_3.filter((frame) => !(TTY_FRAMES as readonly string[]).includes(frame));
    const { link, raw } = await rig({ peer: { protocol: '1.3', frames: without } });
    const opened = link.openTerminal('s1', { cols: 80, rows: 24 });
    expect(opened.terminal).toBeNull();
    expect(opened.refused).toMatch(/does not announce tty\.open/);
    const old = await rig({ peer: { protocol: '1.2', frames: [...FRAMES_ADDED_IN_1_3] } });
    expect(old.link.openTerminal('s1', { cols: 80, rows: 24 }).refused).toMatch(/needs protocol 1\.3/);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(raw.some((frame) => String(frame['type']).startsWith('tty.'))).toBe(false);
  });
});

describe('the hub’s offset rule (A3.6)', () => {
  /** A hub-side terminal fed frames by hand; answers what it delivered. */
  const fed = (frames: readonly { offset: number; data: string; reset?: true }[]): string[] => {
    const hub = new HubTerminals();
    const terminal = hub.open('s1', { cols: 80, rows: 24 }, () => undefined);
    const got: string[] = [];
    terminal.onOutput((data, reset) => got.push(reset ? `[reset]${data}` : data));
    for (const frame of frames) hub.frame({ type: 'tty.output', s: 's1', id: terminal.id, ...frame });
    return got;
  };

  it('delivers a chunk only where it continues: an overlap is trimmed, a repeat dropped, one from beyond waits', () => {
    expect(
      fed([
        { offset: 0, data: 'abc' },
        { offset: 1, data: 'bcde' },
      ]),
    ).toEqual(['abc', 'de']);
    expect(
      fed([
        { offset: 0, data: 'abc' },
        { offset: 0, data: 'abc' },
        { offset: 3, data: 'd' },
      ]),
    ).toEqual(['abc', 'd']);
    // From beyond what the hub holds (a live frame racing the replay it asked for): not taken, the replay brings it.
    expect(
      fed([
        { offset: 0, data: 'ab' },
        { offset: 5, data: 'fg' },
        { offset: 2, data: 'cdefg' },
      ]),
    ).toEqual(['ab', 'cdefg']);
    // The worker's log no longer reaches back: the gap is said, and what follows is taken from there.
    expect(
      fed([
        { offset: 0, data: 'ab' },
        { offset: 9, data: '', reset: true },
        { offset: 9, data: 'jk' },
      ]),
    ).toEqual(['ab', '[reset]', 'jk']);
  });
});
