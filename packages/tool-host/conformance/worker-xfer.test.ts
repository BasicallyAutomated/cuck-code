/**
 * Transfer in frames (protocol 1.3, ../src/protocol/worker-xfer.ts; ledger L.20, cc232) on BOTH hosts' worker sides,
 * one scenario each: the Node `WorkerSide` (../src/wire/worker-side.ts, with a git handler of the worker's shape) and
 * the Rust one (`tool-host --worker-stdio --worker-data-folder`, src-tauri/tool-host/src/worker/xfer.rs and
 * transfers.rs; needs `TOOL_HOST_RUST_BIN`). The hub end is the real `WorkerLink`:
 *
 *  - a clone in frames (a 300 KiB binary, so many chunks): the folder becomes the branch at its commit, every file
 *    byte-identical; a collect in frames brings a commit back as a bundle the hub fetches, byte-identical;
 *  - a lane clone and push in frames, the same way;
 *  - resumable: the socket dropped mid-clone and attached again, the clone completes byte-identical;
 *  - refused, the same on both: a frame over 64 KiB (`too-large`), a chunk over 32 KiB (`too-large`), a chunk past
 *    the next (`out-of-order`), an end that does not match (`mismatch`) — each fails the transfer, never the session.
 *
 * Mutants (xfer-mutants.sh): the Node seams `xferSeams` and the Rust `xfer-mutants` build each accept one refused
 * frame, and the refusal cases above then fail.
 */
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, open as openFile, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeToolHost } from '../src/node/index.ts';
import { XFER_FRAMES } from '../src/protocol/worker-xfer.ts';
import type { LaneCloneMessage, LanePushMessage, LaneResult } from '../src/protocol/worker-frames.ts';
import type { SessionOpenMessage, TransferMessage, TransferResult } from '../src/protocol/worker.ts';
import { memoryJournal, WorkerLink, WorkerSide, workerSocketPair, type WorkerSocket } from '../src/wire/worker.ts';
import { resetXferSeams, xferSeams, type XferRoad } from '../src/wire/worker-xfer.ts';

const DATA = '.cuck';
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Hub',
  GIT_AUTHOR_EMAIL: 'hub@example.com',
  GIT_COMMITTER_NAME: 'Hub',
  GIT_COMMITTER_EMAIL: 'hub@example.com',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...IDENTITY } }).trim();
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const PEER = { protocol: '1.3', frames: ['lane.clone', 'lane.push', ...XFER_FRAMES] };

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  resetXferSeams();
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function temp(prefix: string): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), prefix)));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// ── a git handler of the worker's shape, for the Node side (the CLI's own is packages/cli/src/worker/sync.ts) ──────

async function receive(road: XferRoad, file: string): Promise<void> {
  if (road.incoming === null) throw new Error('no bundle is coming');
  const handle = await openFile(file, 'wx');
  try {
    for await (const chunk of road.incoming) await handle.write(chunk);
  } finally {
    await handle.close();
  }
  await road.incoming.done;
}

async function cloneInto(
  road: XferRoad,
  cwd: string,
  root: string,
  branch: string,
  bundleRel: string,
): Promise<string> {
  await mkdir(path.join(root, DATA, 'sync'), { recursive: true });
  const name = `${randomBytes(8).toString('hex')}.bundle`;
  await receive(road, path.join(root, DATA, 'sync', name));
  git(cwd, 'init', '-q');
  git(cwd, 'fetch', '-q', '--no-tags', `${bundleRel}/${name}`, `refs/heads/${branch}`);
  git(cwd, 'checkout', '-q', '-B', branch, 'FETCH_HEAD');
  await rm(path.join(root, DATA, 'sync', name));
  return git(cwd, 'rev-parse', 'HEAD');
}

async function bundleOut(road: XferRoad, cwd: string, root: string, branch: string, base: string, rel: string) {
  const head = git(cwd, 'rev-parse', `refs/heads/${branch}`);
  if (head === base) return { ok: true as const, head, size: 0 };
  await mkdir(path.join(root, DATA, 'collect'), { recursive: true });
  const name = `${randomBytes(8).toString('hex')}.bundle`;
  git(cwd, 'bundle', 'create', '--quiet', `${rel}/${name}`, `refs/heads/${branch}`, `^${base}`);
  const bytes = await readFile(path.join(root, DATA, 'collect', name));
  const sent = await road.send([bytes]);
  await rm(path.join(root, DATA, 'collect', name));
  return { ok: true as const, head, ...sent };
}

const nodeTransfer = async (
  order: TransferMessage,
  open: SessionOpenMessage,
  road?: XferRoad,
): Promise<TransferResult> => {
  if (road === undefined) throw new Error('this worker moves bundles in frames only');
  if (order.kind === 'clone') {
    const head = await cloneInto(road, open.root, open.root, order.branch, `${DATA}/sync`);
    if (head !== order.head) throw new Error(`the clone landed at ${head}`);
    return { ok: true, head };
  }
  return bundleOut(road, open.root, open.root, order.branch, order.base, `${DATA}/collect`);
};

const nodeLane = async (
  order: LaneCloneMessage | LanePushMessage,
  open: SessionOpenMessage,
  road?: XferRoad,
): Promise<LaneResult> => {
  if (road === undefined) throw new Error('this worker moves bundles in frames only');
  if (order.type === 'lane.clone') {
    const tree = path.join(open.root, DATA, 'lanes', order.folder);
    await mkdir(tree, { recursive: true });
    const head = await cloneInto(road, tree, open.root, order.branch, '../../sync');
    git(tree, 'config', '--local', 'cuck.lane', order.laneId);
    return { ok: true, head };
  }
  const tree = path.join(open.root, DATA, 'lanes', `lane-${order.laneId}`);
  return bundleOut(road, tree, open.root, order.branch, order.base, '../../collect');
};

// ── the two hosts ────────────────────────────────────────────────────────────────────────────────────────────

/** One host's worker side under test, with its own folder: the hub's link, raw frames, a drop and a re-attach. */
interface Subject {
  readonly link: WorkerLink;
  readonly root: string;
  /** Frames as the worker sent them (raw mode). */
  readonly seen: string[];
  sendRaw(frame: string): Promise<void>;
  sever(): void;
  reattach(): void;
}

type Factory = (raw: boolean, slow?: boolean) => Promise<Subject>;

/** How long after the clone starts the socket is cut: mid-transfer on the slowed Node pair, at once on the pipe. */
const CUT_AFTER_MS = { node: 120, rust: 0 } as const;

const nodeFactory: Factory = async (raw, slow) => {
  const root = await temp('cc-xfer-node-');
  const side = await WorkerSide.start({
    journal: memoryJournal(),
    createHost: (open) => createNodeToolHost({ root: open.root, env: process.env, permissions: { mode: 'plan' } }),
    onTransfer: nodeTransfer,
    onLane: nodeLane,
  });
  const link = new WorkerLink();
  const seen: string[] = [];
  let pair = workerSocketPair(slow === true ? { bytesPerMs: 400 } : {});
  const attach = () => {
    const [hubEnd, workerEnd] = pair;
    if (raw) hubEnd.onText((frame) => void seen.push(frame));
    else link.attach(hubEnd, PEER);
    side.attach(workerEnd);
  };
  attach();
  cleanups.push(async () => {
    link.close();
    await side.close();
  });
  return {
    link,
    root,
    seen,
    sendRaw: (frame) => pair[0].sendText(frame),
    sever: () => {
      pair.sever();
    },
    reattach: () => {
      pair = workerSocketPair();
      attach();
    },
  };
};

const binary = process.env['TOOL_HOST_RUST_BIN'];
const required = process.env['REQUIRE_RUST_HOST'] === '1';

const rustFactory =
  (bin: string): Factory =>
  async (raw) => {
    const root = await temp('cc-xfer-rust-');
    const child: ChildProcessWithoutNullStreams = spawn(
      bin,
      ['--worker-stdio', '--worker-root', root, '--worker-data-folder', DATA, '--no-prompt'],
      { env: { ...process.env, ...IDENTITY }, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    child.stderr.resume();
    const link = new WorkerLink();
    const seen: string[] = [];
    let listeners = {
      texts: [] as ((frame: string) => void)[],
      closes: [] as (() => void)[],
      open: true,
      resumed: false,
    };
    createInterface({ input: child.stdout }).on('line', (line) => {
      const end = listeners;
      if (!end.open || !line.startsWith('T')) return;
      const text = line.slice(1);
      if (!end.resumed) {
        if (!text.startsWith('{"type":"resume"') && !text.includes('"type":"resume"')) return;
        end.resumed = true;
      }
      for (const listener of end.texts) listener(text);
    });
    const socketOf = (end: typeof listeners): WorkerSocket => ({
      sendText: (frame) =>
        end.open
          ? new Promise((resolve, reject) => {
              child.stdin.write(`T${frame}\n`, (error) => {
                if (error) reject(error);
                else resolve();
              });
            })
          : Promise.reject(new Error('socket closed')),
      sendBinary: (bytes) =>
        new Promise((resolve) => {
          child.stdin.write(`B${Buffer.from(bytes).toString('base64')}\n`, () => {
            resolve();
          });
        }),
      onText: (listener) => void end.texts.push(listener),
      onBinary: () => undefined,
      onClose: (listener) => void end.closes.push(listener),
      close: () => {
        end.open = false;
      },
    });
    const attach = () => {
      child.stdin.write('X\nA\n');
      const socket = socketOf(listeners);
      if (raw) socket.onText((frame) => void seen.push(frame));
      else link.attach(socket, PEER);
    };
    attach();
    const exited = new Promise<void>((resolve) =>
      child.once('exit', () => {
        resolve();
      }),
    );
    cleanups.push(async () => {
      link.close();
      child.stdin.end();
      const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
      await exited;
      clearTimeout(timer);
    });
    return {
      link,
      root,
      seen,
      sendRaw: (frame) => socketOf(listeners).sendText(frame),
      sever: () => {
        const end = listeners;
        end.open = false;
        queueMicrotask(() => {
          for (const listener of end.closes) listener();
        });
      },
      reattach: () => {
        listeners = { texts: [], closes: [], open: true, resumed: false };
        attach();
      },
    };
  };

// ── the scenario ─────────────────────────────────────────────────────────────────────────────────────────────

async function hubRepo(): Promise<{ dir: string; head: string; blob: Buffer; bundle: Buffer }> {
  const dir = await temp('cc-xfer-hub-');
  git(dir, 'init', '-q', '-b', 'main');
  const blob = randomBytes(300 * 1024);
  await writeFile(path.join(dir, 'blob.bin'), blob);
  await writeFile(path.join(dir, 'README.md'), '# frames\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'chore: start');
  git(dir, 'bundle', 'create', '--quiet', 'main.bundle', 'refs/heads/main');
  const bundle = await readFile(path.join(dir, 'main.bundle'));
  await rm(path.join(dir, 'main.bundle'));
  return { dir, head: git(dir, 'rev-parse', 'HEAD'), blob, bundle };
}

const cloneOrder = (hub: { head: string; bundle: Buffer }) =>
  ({
    kind: 'clone',
    path: '',
    token: '',
    branch: 'main',
    head: hub.head,
    size: hub.bundle.byteLength,
    sha256: sha256(hub.bundle),
  }) as const;

/** Waits for the worker's frames (raw mode) until one matches. */
async function frameMatching(
  subject: Subject,
  match: (frame: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown>> {
  const end = Date.now() + 10_000;
  while (Date.now() < end) {
    for (const text of subject.seen) {
      const frame = JSON.parse(text) as Record<string, unknown>;
      if (match(frame)) return frame;
    }
    await new Promise((done) => setTimeout(done, 20));
  }
  throw new Error('no such frame from the worker');
}

/** Opens a session in raw mode, orders a clone in frames and returns it ready for hand-made chunks. */
async function rawClone(subject: Subject, size: number): Promise<void> {
  await frameMatching(subject, (frame) => frame['type'] === 'resume');
  await subject.sendRaw(JSON.stringify({ type: 'session.open', s: 's1', root: subject.root, permissionMode: 'plan' }));
  await new Promise((done) => setTimeout(done, 150));
  await subject.sendRaw(
    JSON.stringify({
      type: 'transfer',
      s: 's1',
      id: 't1',
      kind: 'clone',
      road: 'frames',
      path: '',
      token: '',
      branch: 'main',
      head: 'a'.repeat(40),
      size,
      sha256: 'b'.repeat(64),
    }),
  );
}

const chunk = (seq: number, bytes: Uint8Array) =>
  JSON.stringify({ type: 'xfer.chunk', s: 's1', id: 't1', seq, data: Buffer.from(bytes).toString('base64') });

/** The refusal the worker answered (its `xfer.fail`'s error), and that the transfer failed with it. */
async function refusalOf(subject: Subject): Promise<string> {
  const fail = await frameMatching(subject, (frame) => frame['type'] === 'xfer.fail');
  const result = await frameMatching(subject, (frame) => frame['type'] === 'transfer.result');
  expect(result['ok']).toBe(false);
  return String(fail['error']);
}

/** Whether the worker refused a frame over 64 KiB (the oversized mutant must make this false). */
async function refusesOversizedFrame(factory: Factory): Promise<boolean> {
  const subject = await factory(true);
  await rawClone(subject, 1_000_000);
  // A frame over 64 KiB (a chunk's data padded past it), never a valid chunk on the wire.
  await subject.sendRaw(
    JSON.stringify({
      type: 'xfer.chunk',
      s: 's1',
      id: 't1',
      seq: 1,
      data: Buffer.alloc(30_000).toString('base64'),
      pad: 'x'.repeat(30_000),
    }),
  );
  await subject.sendRaw(chunk(1, Buffer.alloc(40 * 1024)));
  const fail = await frameMatching(
    subject,
    (frame) => frame['type'] === 'xfer.fail' || frame['type'] === 'xfer.ack',
  ).catch(() => null);
  return fail?.['type'] === 'xfer.fail' && String(fail['error']).startsWith('too-large');
}

/** Whether the worker refused a chunk past the next one (the out-of-order mutant must make this false). */
async function refusesOutOfOrder(factory: Factory): Promise<boolean> {
  const subject = await factory(true);
  await rawClone(subject, 1_000);
  await subject.sendRaw(chunk(1, Buffer.from('one')));
  await subject.sendRaw(chunk(3, Buffer.from('three')));
  const fail = await frameMatching(
    subject,
    (frame) => frame['type'] === 'xfer.fail' || (frame['type'] === 'xfer.ack' && Number(frame['seq']) >= 2),
  ).catch(() => null);
  return fail?.['type'] === 'xfer.fail' && String(fail['error']).startsWith('out-of-order');
}

function scenario(name: string, factory: Factory, cutAfterMs: number): void {
  describe(`transfer in frames: ${name}`, () => {
    it('clones a branch and collects a commit back, byte-identical', async () => {
      const hub = await hubRepo();
      const subject = await factory(false);
      const folder = path.join(subject.root, 'work');
      await mkdir(folder);
      await subject.link.openSession('s1', folder, 'plan');
      const cloned = await subject.link.transferInFrames('s1', cloneOrder(hub), { send: [hub.bundle] });
      expect(cloned).toEqual({ ok: true, head: hub.head });
      expect(await readFile(path.join(folder, 'blob.bin'))).toEqual(hub.blob);
      const change = randomBytes(70 * 1024);
      await writeFile(path.join(folder, 'result.bin'), change);
      git(folder, 'add', 'result.bin');
      git(folder, 'commit', '-qm', 'feat: result');
      const head = git(folder, 'rev-parse', 'HEAD');
      const chunks: Uint8Array[] = [];
      const collected = await subject.link.transferInFrames(
        's1',
        { kind: 'collect', path: '', token: '', branch: 'main', base: hub.head, maxBytes: 10_000_000 },
        {
          maxBytes: 10_000_000,
          receive: async (incoming) => {
            for await (const piece of incoming) chunks.push(piece);
          },
        },
      );
      const bundle = Buffer.concat(chunks);
      expect(collected).toEqual({ ok: true, head, size: bundle.byteLength, sha256: sha256(bundle) });
      await writeFile(path.join(hub.dir, 'in.bundle'), bundle);
      git(hub.dir, 'fetch', '-q', 'in.bundle', 'refs/heads/main:refs/heads/collected');
      expect(git(hub.dir, 'rev-parse', 'collected')).toBe(head);
      expect(execFileSync('git', ['show', 'collected:result.bin'], { cwd: hub.dir })).toEqual(change);
    }, 60_000);

    it('clones and pushes a lane, byte-identical', async () => {
      const hub = await hubRepo();
      const subject = await factory(false);
      await subject.link.openSession('s1', subject.root, 'plan');
      const order = cloneOrder(hub);
      const placed = await subject.link.laneInFrames(
        's1',
        {
          type: 'lane.clone',
          laneId: 'L1',
          path: '',
          token: '',
          branch: 'main',
          folder: 'lane-L1',
          base: hub.head,
          head: hub.head,
          size: order.size,
          sha256: order.sha256,
        },
        { send: [hub.bundle] },
      );
      expect(placed).toEqual({ ok: true, head: hub.head });
      const tree = path.join(subject.root, DATA, 'lanes', 'lane-L1');
      expect(await readFile(path.join(tree, 'blob.bin'))).toEqual(hub.blob);
      await writeFile(path.join(tree, 'lane.txt'), 'from the lane\n');
      git(tree, 'add', 'lane.txt');
      git(tree, 'commit', '-qm', 'docs: lane');
      const head = git(tree, 'rev-parse', 'HEAD');
      const chunks: Uint8Array[] = [];
      const pushed = await subject.link.laneInFrames(
        's1',
        { type: 'lane.push', laneId: 'L1', path: '', token: '', branch: 'main', base: hub.head, maxBytes: 10_000_000 },
        {
          maxBytes: 10_000_000,
          receive: async (incoming) => {
            for await (const piece of incoming) chunks.push(piece);
          },
        },
      );
      expect(pushed).toMatchObject({ ok: true, head });
      await writeFile(path.join(hub.dir, 'lane.bundle'), Buffer.concat(chunks));
      git(hub.dir, 'fetch', '-q', 'lane.bundle', 'refs/heads/main:refs/heads/lane');
      expect(git(hub.dir, 'show', 'lane:lane.txt')).toBe('from the lane');
    }, 60_000);

    it('resumes: the socket dropped mid-clone and attached again, the clone completes byte-identical', async () => {
      const hub = await hubRepo();
      const subject = await factory(false, true);
      const folder = path.join(subject.root, 'resumed');
      await mkdir(folder);
      await subject.link.openSession('s1', folder, 'plan');
      const cloning = subject.link.transferInFrames('s1', cloneOrder(hub), { send: [hub.bundle] });
      if (cutAfterMs > 0) await new Promise((done) => setTimeout(done, cutAfterMs));
      subject.sever();
      await new Promise((done) => setTimeout(done, 100));
      subject.reattach();
      expect(await cloning).toEqual({ ok: true, head: hub.head });
      expect(await readFile(path.join(folder, 'blob.bin'))).toEqual(hub.blob);
    }, 60_000);

    it('refuses a frame over 64 KiB and a chunk over 32 KiB (too-large)', async () => {
      expect(await refusesOversizedFrame(factory)).toBe(true);
      const subject = await factory(true);
      await rawClone(subject, 1_000_000);
      await subject.sendRaw(chunk(1, Buffer.alloc(40 * 1024)));
      expect(await refusalOf(subject)).toMatch(/^too-large/);
    }, 30_000);

    it('refuses a chunk past the next one (out-of-order), and an end that does not match (mismatch)', async () => {
      expect(await refusesOutOfOrder(factory)).toBe(true);
      const subject = await factory(true);
      await rawClone(subject, 3);
      await subject.sendRaw(chunk(1, Buffer.from('abc')));
      await subject.sendRaw(
        JSON.stringify({ type: 'xfer.end', s: 's1', id: 't1', chunks: 1, size: 3, sha256: 'c'.repeat(64) }),
      );
      expect(await refusalOf(subject)).toMatch(/^mismatch/);
    }, 30_000);
  });
}

scenario('node worker side', nodeFactory, CUT_AFTER_MS.node);

describe('transfer in frames: node mutants are caught', () => {
  it('MUTANT caught: a frame over 64 KiB accepted', async () => {
    xferSeams.refuseOversized = () => false;
    expect(await refusesOversizedFrame(nodeFactory)).toBe(false);
  }, 30_000);
  it('MUTANT caught: an out-of-order frame accepted', async () => {
    xferSeams.refuseOutOfOrder = () => false;
    expect(await refusesOutOfOrder(nodeFactory)).toBe(false);
  }, 30_000);
});

if (binary !== undefined && binary !== '' && existsSync(binary) && process.platform !== 'win32') {
  scenario('rust worker side', rustFactory(binary), CUT_AFTER_MS.rust);
} else if (required) {
  describe('transfer in frames: rust worker side', () => {
    it('has a built tool-host binary', () => {
      throw new Error(`TOOL_HOST_RUST_BIN does not name a built binary: ${binary ?? '(unset)'}`);
    });
  });
} else {
  describe.skip('transfer in frames: rust worker side (set TOOL_HOST_RUST_BIN)', () => {
    it('runs with the built binary', () => undefined);
  });
}
