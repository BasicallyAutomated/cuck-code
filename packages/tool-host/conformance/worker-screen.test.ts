/**
 * Screenshots on the worker wire (protocol 1.3 `screen.capture` → `screen.capture.result` + the image as binary
 * frames under the same `s` and `id`, A3.23), between the hub's `WorkerLink` and the Node worker side with the Node
 * host's capture (../src/node/screen.ts) over a stand-in X display. The bytes arrive whole and unchanged, a neighbour
 * session's calls keep flowing beside them, a worker that does not announce the frame is never sent one, a headless
 * worker says `no_display`, and bytes that do not match the result's size and hash are refused. The end-to-end proof
 * (a lease, the agent's tool, a real X server on the disposable VM) is server/features/machines/screen.test.ts.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeToolHost } from '../src/node/index.ts';
import { captureScreen } from '../src/node/screen.ts';
import { FRAMES_ADDED_IN_1_3, type PeerProtocol } from '../src/protocol/negotiate.ts';
import { memoryJournal, WorkerLink, WorkerSide, workerSocketPair, type WorkerScreenShot } from '../src/wire/worker.ts';
import { fakeDisplay, pngPixels, xwdDump } from './screen-fixture.ts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

const ALL: PeerProtocol = { protocol: '1.3', frames: [...FRAMES_ADDED_IN_1_3] };

async function pair(
  onScreen: (order: { readonly maxEdge?: number }) => Promise<WorkerScreenShot>,
  peer: PeerProtocol = ALL,
) {
  const root = await mkdtemp(path.join(tmpdir(), 'cc-screen-wire-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  let asked = 0;
  const side = await WorkerSide.start({
    journal: memoryJournal(),
    createHost: (open) => createNodeToolHost({ root: open.root, env: process.env, permissions: { mode: 'plan' } }),
    onScreen: (order) => {
      asked += 1;
      return onScreen(order);
    },
  });
  const link = new WorkerLink({ maxFrameBytes: 4096 });
  const [hubEnd, workerEnd] = workerSocketPair();
  link.attach(hubEnd, peer);
  side.attach(workerEnd);
  const session = await link.openSession('s1', root, 'plan');
  const neighbour = await link.openSession('n1', root, 'plan');
  cleanups.push(async () => {
    session.close();
    neighbour.close();
    await side.close();
    link.close();
  });
  return { link, neighbour, asked: () => asked };
}

describe.skipIf(process.platform === 'win32')('protocol 1.3 screen.capture on the worker wire', () => {
  it('answers the result and the image as binary frames; the bytes arrive whole', async () => {
    const display = await fakeDisplay(xwdDump(300, 200, (x, y) => [x % 256, y % 256, 7]));
    cleanups.push(() => rm(display.dir, { recursive: true, force: true }));
    const { link, neighbour } = await pair((order) =>
      captureScreen({ env: display.env, ...(order.maxEdge === undefined ? {} : { maxEdge: order.maxEdge }) }),
    );
    // A small frame cap: the 70 kB image goes as many binary frames, while the neighbour's call goes between them.
    const [shot, read] = await Promise.all([
      link.screenCapture('s1', {}),
      neighbour.call({ id: 'r', tool: 'fs.list', input: { path: '.' } }),
    ]);
    expect(read.ok).toBe(true);
    if (!shot.ok) throw new Error(`${shot.reason}: ${shot.error}`);
    expect(shot).toMatchObject({ mediaType: 'image/png', width: 300, height: 200, bytes: shot.data.byteLength });
    const pixels = pngPixels(shot.data);
    expect(pixels?.at(123, 45)).toEqual([123, 45, 7]);
    expect(pixels?.at(299, 199)).toEqual([299 % 256, 199, 7]);

    const scaled = await link.screenCapture('s1', { maxEdge: 60 });
    expect(scaled).toMatchObject({ ok: true, width: 60, height: 40 });
  });

  it('a headless worker answers ok: false with no_display; a refusal carries its reason', async () => {
    const { link } = await pair(() => captureScreen({ env: { PATH: process.env['PATH'] ?? '' } }));
    expect(await link.screenCapture('s1')).toMatchObject({ ok: false, reason: 'no_display' });
    const denied = await pair(() => Promise.resolve({ ok: false, reason: 'denied', error: 'not shared' }));
    expect(await denied.link.screenCapture('s1')).toEqual({ ok: false, reason: 'denied', error: 'not shared' });
  });

  it('a worker that does not announce screen.capture is never sent one (negative control)', async () => {
    const quiet = await pair(() => Promise.resolve({ ok: false, reason: 'denied', error: 'x' }), {
      protocol: '1.3',
      frames: ['lane.clone', 'lane.push'],
    });
    expect(await quiet.link.screenCapture('s1')).toMatchObject({ ok: false, reason: 'unsupported' });
    const old = await pair(() => Promise.resolve({ ok: false, reason: 'denied', error: 'x' }), { protocol: '1.2' });
    expect(await old.link.screenCapture('s1')).toMatchObject({ ok: false, reason: 'unsupported' });
    expect(quiet.asked() + old.asked()).toBe(0);
  });

  it('bytes that do not match the result’s size and hash are refused', async () => {
    const image = new Uint8Array(5000).fill(9);
    const { link } = await pair(() =>
      Promise.resolve({
        ok: true,
        mediaType: 'image/png',
        width: 10,
        height: 10,
        bytes: 5000,
        sha256: 'a'.repeat(64),
        capturedAt: 1,
        data: image,
      }),
    );
    expect(await link.screenCapture('s1')).toMatchObject({ ok: false, error: 'the screenshot did not arrive intact' });
  });
});
