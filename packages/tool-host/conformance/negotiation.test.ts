/**
 * Protocol 1.3 negotiation (W3, lane cc27): a frame 1.3 added is refused for a 1.2 peer with the version error, while a
 * 1.2 client keeps running unchanged against a 1.3 host; and the real worker side of today (which serves no 1.3 frame)
 * refuses one it is sent without losing its session. The mutant at the end proves the check reads the version table:
 * with 1.3's frames filed under 1.2 the frame would go out.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeToolHost } from '../src/node/index.ts';
import { formatVersion, TOOL_PROTOCOL_VERSION } from '../src/protocol/version.ts';
import { checkPeerFrame, FRAME_SINCE, FRAMES_ADDED_IN_1_3, type PeerProtocol } from '../src/protocol/negotiate.ts';
import type { WorkerSelfReport } from '../src/wire/worker-auth.ts';
import { channelPair } from '../src/wire/channel.ts';
import { serveToolHost } from '../src/wire/server.ts';
import { TTY_FRAMES } from '../src/protocol/worker-frames.ts';
import { memoryJournal, WorkerLink, WorkerSide, workerSocketPair } from '../src/wire/worker.ts';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function project(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cc27-negotiate-'));
  dirs.push(root);
  await writeFile(path.join(root, 'README.md'), 'Hello 1.2.\n');
  return root;
}

type Frame = Record<string, unknown>;

/** Collects frames from one end; `next(match)` resolves with the first (already seen or later) that matches. */
function inbox(
  subscribe: (listener: (text: string) => void) => void,
): (match: (frame: Frame) => boolean) => Promise<Frame> {
  const seen: Frame[] = [];
  const waiting: { match: (frame: Frame) => boolean; resolve: (frame: Frame) => void }[] = [];
  subscribe((text) => {
    const frame = JSON.parse(text) as Frame;
    const at = waiting.findIndex((wait) => wait.match(frame));
    if (at >= 0) waiting.splice(at, 1)[0]?.resolve(frame);
    else seen.push(frame);
  });
  return (match) => {
    const at = seen.findIndex(match);
    if (at >= 0) return Promise.resolve(seen.splice(at, 1)[0] as Frame);
    return new Promise((resolve) => waiting.push({ match, resolve }));
  };
}

describe('protocol 1.3 negotiation', () => {
  it('refuses every 1.3 frame for a 1.2 peer with the version error, whatever it announces', () => {
    const peer: PeerProtocol = { protocol: '1.2', frames: [...FRAMES_ADDED_IN_1_3] };
    for (const frame of FRAMES_ADDED_IN_1_3) {
      const refusal = checkPeerFrame(frame, peer);
      expect(refusal?.code).toBe('protocol_error');
      expect(refusal?.details).toEqual({ needs: '1.3', peer: '1.2' });
    }
    // The 1.2 frames still go to it.
    expect(checkPeerFrame('transfer', peer)).toBeNull();
    expect(checkPeerFrame('session.open', { protocol: '1.2' })).toBeNull();
  });

  it('sends a 1.3 frame only to a 1.3 peer that announces it', () => {
    expect(checkPeerFrame('screen.capture', { protocol: '1.3' })?.code).toBe('unsupported');
    expect(checkPeerFrame('screen.capture', { protocol: '1.3', frames: ['lane.clone'] })?.code).toBe('unsupported');
    expect(checkPeerFrame('screen.capture', { protocol: '1.3', frames: ['screen.capture'] })).toBeNull();
    expect(checkPeerFrame('screen.capture', { protocol: '2.0', frames: ['screen.capture'] })?.code).toBe(
      'protocol_error',
    );
    expect(checkPeerFrame('screen.capture', { protocol: 'nonsense' })?.code).toBe('protocol_error');
  });

  it("a worker's self-report is a peer descriptor", () => {
    const report: Pick<WorkerSelfReport, 'protocol'> = { protocol: '1.2' };
    const peer: PeerProtocol = report;
    expect(checkPeerFrame('lane.push', peer)?.code).toBe('protocol_error');
  });

  it('a 1.2 client runs unchanged against the 1.3 host (negative control)', async () => {
    const root = await project();
    const host = await createNodeToolHost({ root, env: {} });
    const [client, server] = channelPair();
    serveToolHost(host, server);
    const next = inbox((listener) => {
      client.onFrame(listener);
    });
    client.send(JSON.stringify({ type: 'hello', protocol: '1.2', client: { name: 'old-client', version: '1.2.0' } }));
    const hello = await next((frame) => frame['type'] === 'hello' || frame['type'] === 'error');
    expect(hello['type']).toBe('hello');
    expect(hello['protocol']).toBe(formatVersion(TOOL_PROTOCOL_VERSION));
    // Nothing 1.3 adds is required of it: it never sees a 1.3 frame and reads what it knows.
    expect(hello['frames']).toBeUndefined();
    client.send(JSON.stringify({ type: 'call', id: 'r1', tool: 'fs.read', input: { path: 'README.md' } }));
    const read = await next((frame) => frame['type'] === 'result' && frame['id'] === 'r1');
    expect(read['ok']).toBe(true);
    expect((read['output'] as { content: string }).content).toBe('Hello 1.2.\n');
    client.close();
    await host.dispose();
  });

  it('a worker side with no screen handler answers a 1.3 frame it does not serve as unsupported and keeps the session', async () => {
    const root = await project();
    const side = await WorkerSide.start({
      journal: memoryJournal(),
      createHost: (open) => createNodeToolHost({ root: open.root, env: {} }),
    });
    const [hub, worker] = workerSocketPair();
    const next = inbox((listener) => {
      hub.onText(listener);
    });
    side.attach(worker);
    await next((frame) => frame['type'] === 'resume');
    await hub.sendText(JSON.stringify({ type: 'session.open', s: 'a', root, permissionMode: 'plan' }));
    await hub.sendText(
      JSON.stringify({ type: 'hello', s: 'a', protocol: '1.2', client: { name: 'hub', version: '1.2.0' } }),
    );
    expect((await next((frame) => frame['type'] === 'hello' && frame['s'] === 'a'))['protocol']).toBe(
      formatVersion(TOOL_PROTOCOL_VERSION),
    );
    await hub.sendText(JSON.stringify({ type: 'screen.capture', s: 'a', id: 'shot1' }));
    // cc36 (A3.23): the frame is the worker side's now; without a handler its answer is the frame's own refusal.
    const refused = await next((frame) => frame['type'] === 'screen.capture.result' && frame['s'] === 'a');
    expect(refused).toMatchObject({ id: 'shot1', ok: false, reason: 'unsupported' });
    await hub.sendText(
      JSON.stringify({ type: 'call', s: 'a', id: 'r2', tool: 'fs.read', input: { path: 'README.md' } }),
    );
    const read = await next((frame) => frame['type'] === 'result' && frame['id'] === 'r2');
    expect(read['ok']).toBe(true);
    await side.close();
  });

  it('the terminal frames (A3.6): a 1.2 worker is refused with the version error, a 1.3 one without them as unsupported, cleanly', async () => {
    for (const frame of TTY_FRAMES) {
      const old = checkPeerFrame(frame, { protocol: '1.2', frames: [...FRAMES_ADDED_IN_1_3] });
      expect(old?.code).toBe('protocol_error');
      expect(old?.details).toEqual({ needs: '1.3', peer: '1.2' });
      // A 1.3 worker from before the terminals (it announces the rest of 1.3, not these).
      const before = FRAMES_ADDED_IN_1_3.filter((name) => !(TTY_FRAMES as readonly string[]).includes(name));
      const refusal = checkPeerFrame(frame, { protocol: '1.3', frames: before });
      expect(refusal?.code).toBe('unsupported');
      expect(refusal?.details).toEqual({ frame });
      expect(checkPeerFrame(frame, { protocol: '1.3', frames: [...TTY_FRAMES] })).toBeNull();
    }
    // Through the real link: nothing is sent, the refusal is a value (never a throw), the session goes on.
    const root = await project();
    const side = await WorkerSide.start({
      journal: memoryJournal(),
      createHost: (open) => createNodeToolHost({ root: open.root, env: {} }),
    });
    const link = new WorkerLink();
    const [hubEnd, workerEnd] = workerSocketPair();
    const sent: string[] = [];
    workerEnd.onText((text) => sent.push(text));
    link.attach(hubEnd, { protocol: '1.3', frames: ['lane.clone', 'lane.push'] });
    side.attach(workerEnd);
    const session = await link.openSession('a', root, 'plan');
    const opened = link.openTerminal('a', { cols: 80, rows: 24 });
    expect(opened.terminal).toBeNull();
    expect(opened.refused).toBe('the peer does not announce tty.open');
    expect(sent.some((text) => text.includes('"tty.'))).toBe(false);
    const read = await session.call({ id: 'r3', tool: 'fs.read', input: { path: 'README.md' } });
    expect(read.ok).toBe(true);
    // A tty.open sent anyway (a hub that skipped the check) is answered with a refusal, and the session still works.
    const next = inbox((listener) => {
      hubEnd.onText(listener);
    });
    await hubEnd.sendText(JSON.stringify({ type: 'tty.open', s: 'a', id: 't9', cols: 80, rows: 24 }));
    expect(await next((frame) => frame['type'] === 'tty.exit')).toMatchObject({
      id: 't9',
      error: 'this worker runs no terminals',
    });
    expect((await session.call({ id: 'r4', tool: 'fs.read', input: { path: 'README.md' } })).ok).toBe(true);
    session.close();
    link.close();
    await side.close();
  });

  it('mutant: the terminal frames filed under 1.2 go to a 1.2 worker and to a 1.3 one that never announced them', () => {
    const filedUnder12 = { ...FRAME_SINCE, 'tty.open': 2 } as const;
    const before = FRAMES_ADDED_IN_1_3.filter((name) => !(TTY_FRAMES as readonly string[]).includes(name));
    expect(checkPeerFrame('tty.open', { protocol: '1.2' })?.code).toBe('protocol_error');
    expect(checkPeerFrame('tty.open', { protocol: '1.3', frames: before })?.code).toBe('unsupported');
    // Under the mutated table both refusals of the case above would fail: the frame would go out.
    expect(checkPeerFrame('tty.open', { protocol: '1.2' }, undefined, filedUnder12)).toBeNull();
    expect(checkPeerFrame('tty.open', { protocol: '1.3', frames: before }, undefined, filedUnder12)).toBeNull();
  });

  it('mutant: a version table that forgets 1.3 lets the frame through to a 1.2 peer (the check reads the table)', () => {
    const forgetsVersion = { ...FRAME_SINCE, 'screen.capture': 2 } as const;
    expect(checkPeerFrame('screen.capture', { protocol: '1.2' })?.code).toBe('protocol_error');
    // Under the mutated table the refusal assertions of the first case would fail: the frame would go out.
    expect(checkPeerFrame('screen.capture', { protocol: '1.2' }, undefined, forgetsVersion)).toBeNull();
  });
});
