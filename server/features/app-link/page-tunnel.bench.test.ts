/**
 * The page tunnels' throughput (hub API 2.8), measured: the real page door and HubTunnels against an engine stand-in,
 * over a simulated link whose batches up take UP_MS each (one HTTPS POST to the hub, one at a time) and whose frames
 * down arrive DOWN_MS after they are sent. A session's events go up meanwhile (one small item every EVENT_EVERY_MS),
 * as they do while the person works.
 *
 *   before  the 2.7 shape: a data item per write, 32 items a batch, every post its own batch in a line
 *   after   writes joined into one item while it waits, batches bounded by bytes, posts coalesced (./coalesce.ts)
 *
 * It measures 100 small requests over six keep-alive connections (a cold start's burst), the first event of a stream
 * on an idle link, and the first event of a stream started during the burst. Off by default (it takes a few seconds):
 * `CUCK_BENCH=1 pnpm exec vitest run --project server server/features/app-link/page-tunnel.bench.test.ts`;
 * `CUCK_BENCH_OUT=<file>` also writes the numbers as JSON.
 */
import { writeFileSync } from 'node:fs';
import { Agent, createServer, request, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { Duplex } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  APP_LINK_WORKER_TUNNEL_FRAME_BYTES,
  APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
  workerTunnelBytes,
  workerTunnelChunks,
  type AppLinkWorkerTunnelUpItem,
} from '../../../packages/sdk/src/hub/app-link/worker-tunnel.ts';
import { HubTunnels } from '../machines/hub-tunnel.ts';
import { BatchCoalescer } from './coalesce.ts';
import { createPageDoor } from './page-door.ts';

const UP_MS = 40;
const DOWN_MS = 15;
const EVENT_EVERY_MS = 50;
const REQUESTS = 100;
const CONNECTIONS = 6;
const ROUNDS = Number(process.env['CUCK_BENCH_ROUNDS'] ?? 3);
const quiet = { debug: () => undefined, warn: () => undefined };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Item = AppLinkWorkerTunnelUpItem | { readonly type: 'events'; readonly n: number };

async function startEngine(): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    if (req.url === '/v1/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('event: token\ndata: {"text":"Hello"}\n\n');
      setTimeout(() => res.end('event: done\ndata: {}\n\n'), 200);
      return;
    }
    // A JSON answer of the size the UI's reads have (a list page, a model's entry): head, then body.
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        data: Array.from({ length: 6 }, (_, n) => ({ id: `item-${String(n)}`, title: 'x'.repeat(40) })),
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

async function run(shape: 'before' | 'after', connections = CONNECTIONS) {
  const engine = await startEngine();
  const door = createPageDoor({ engineUrl: () => engine.url, engineToken: 'bench', log: quiet });
  let batches = 0;
  let items = 0;
  const ends = new Map<string, { stream: Duplex; seq: number; received: number }>();
  let tunnels: HubTunnels | null = null;
  const down = (frame: object) => {
    setTimeout(() => tunnels?.onFrame(frame), DOWN_MS);
  };
  /** The hub: one POST at a time, UP_MS each; then its items reach the hub's ends. */
  const post = async (sent: readonly Item[]) => {
    batches += 1;
    items += sent.length;
    await sleep(UP_MS);
    for (const item of sent) {
      if (item.type === 'events') continue;
      const end = ends.get(item.tunnelId);
      if (end === undefined) continue;
      if (item.type === 'workerTunnel.data') {
        const bytes = workerTunnelBytes(item.data);
        end.stream.push(Buffer.from(bytes));
        end.received += bytes.byteLength;
        if (end.received >= APP_LINK_WORKER_TUNNEL_FRAME_BYTES) {
          down({ type: 'workerTunnel.credit', tunnelId: item.tunnelId, bytes: end.received });
          end.received = 0;
        }
      }
    }
    return { seq: batches, status: 'accepted' as const, acceptedRows: [] };
  };
  const coalescer = new BatchCoalescer<Item, Awaited<ReturnType<typeof post>>>({
    send: post,
    ...(shape === 'before' ? { maxItems: 1 } : {}),
  });
  tunnels = new HubTunnels({
    kinds: 'page',
    limits: { perLink: 64, perAgent: null },
    accepting: () => true,
    door: () => door,
    log: quiet,
    ...(shape === 'before'
      ? { batches: { maxItems: 32, maxData: 32 * APP_LINK_WORKER_TUNNEL_FRAME_BYTES, joinWrites: false } }
      : {}),
  });
  tunnels.connect((sent) => coalescer.post(sent), true);
  // A session's events going up while the person works.
  let eventN = 0;
  const events = setInterval(() => {
    eventN += 1;
    void coalescer.post([{ type: 'events', n: eventN }]).catch(() => undefined);
  }, EVENT_EVERY_MS);

  let opened = 0;
  const open = (): Duplex => {
    opened += 1;
    const tunnelId = `wt_${String(opened).padStart(22, 'B')}`;
    const stream = new Duplex({
      read: () => undefined,
      write: (chunk: Buffer, _encoding, done) => {
        const end = ends.get(tunnelId);
        for (const data of workerTunnelChunks(chunk)) {
          if (end === undefined) break;
          end.seq += 1;
          down({ type: 'workerTunnel.data', tunnelId, seq: end.seq, data });
        }
        done();
      },
    });
    // What an http.Agent asks of a pooled socket (the hub's plugin gives its tunnel streams the same).
    Object.assign(stream, {
      setKeepAlive: () => stream,
      setNoDelay: () => stream,
      setTimeout: () => stream,
      ref: () => stream,
      unref: () => stream,
    });
    ends.set(tunnelId, { stream, seq: 0, received: 0 });
    down({
      type: 'workerTunnel.open',
      tunnelId,
      agentId: 'bench',
      kind: 'page',
      window: APP_LINK_WORKER_TUNNEL_INITIAL_WINDOW,
    });
    return stream;
  };
  const agent = new Agent({ keepAlive: true, maxSockets: connections });
  (agent as unknown as { createConnection: () => Socket }).createConnection = () => open() as Socket;
  /** A request through the pool, or (`own`) on a connection of its own, as the plugin opens a stream. */
  const get = (path: string, onFirst?: () => void, own = false) =>
    new Promise<void>((resolve, reject) => {
      const target = own
        ? { host: 'page.invalid', path, createConnection: () => open() as Socket }
        : { host: 'page.invalid', path, agent };
      const req = request(target, (res) => {
        let first = true;
        res.on('data', () => {
          if (first) onFirst?.();
          first = false;
        });
        res.on('end', resolve);
        res.on('error', reject);
      });
      req.on('error', reject);
      req.end();
    });

  // 1. The first event of a stream on an otherwise idle link.
  let started = performance.now();
  let idleFirst = 0;
  await get('/v1/stream', () => (idleFirst = performance.now() - started), true);
  // 2. A cold start's burst, with a stream started at the same moment.
  started = performance.now();
  let busyFirst = 0;
  const burst = Array.from({ length: REQUESTS }, (_, n) => get(`/v1/items?page=${String(n)}`));
  const stream = get('/v1/stream', () => (busyFirst = performance.now() - started), true);
  const batchesBefore = batches;
  const itemsBefore = items;
  await Promise.all(burst);
  const burstMs = performance.now() - started;
  await stream;
  clearInterval(events);
  agent.destroy();
  door.closeAll();
  await engine.close();
  return {
    burstMs: Math.round(burstMs),
    burstBatches: batches - batchesBefore,
    burstItems: items - itemsBefore,
    firstEventIdleMs: Math.round(idleFirst),
    firstEventBusyMs: Math.round(busyFirst),
  };
}

const median = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

describe.skipIf(process.env['CUCK_BENCH'] !== '1')('page tunnels: the bench', () => {
  it('measures 100 small requests and a stream’s first event, before and after coalescing', async () => {
    const results: Record<string, Record<string, number>> = {};
    const configs = [
      ['before', 'before', CONNECTIONS],
      ['after', 'after', CONNECTIONS],
      ['after16', 'after', 16],
    ] as const;
    for (const [name, shape, connections] of configs) {
      const rounds: Awaited<ReturnType<typeof run>>[] = [];
      for (let round = 0; round < ROUNDS; round += 1) rounds.push(await run(shape, connections));
      results[name] = Object.fromEntries(
        Object.keys(rounds[0] ?? {}).map((key) => [key, median(rounds.map((r) => r[key as keyof typeof r]))]),
      );
    }
    const report = {
      upMs: UP_MS,
      downMs: DOWN_MS,
      eventEveryMs: EVENT_EVERY_MS,
      requests: REQUESTS,
      connections: CONNECTIONS,
      rounds: ROUNDS,
      ...results,
    };
    console.log(`page-tunnel bench ${JSON.stringify(report, null, 2)}`);
    const out = process.env['CUCK_BENCH_OUT'];
    if (out !== undefined) writeFileSync(out, JSON.stringify(report, null, 2));
    expect(results['after']?.['burstMs']).toBeLessThan(results['before']?.['burstMs'] ?? 0);
  }, 300_000);
});
