/**
 * Sync and collect on the worker wire (A3.5, protocol 1.2 `transfer` / `transfer.result`): the one request and
 * answer that is not a tool call. The worker answers with the order's id, for the session the order named; the hub
 * never hangs on an answer that cannot come (the session ended, a worker that does not sync), and an answer for
 * another session or an id it never sent changes nothing. The bytes themselves go over HTTPS: the end-to-end proof
 * is server/features/machines/sync.test.ts.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createNodeToolHost } from '../src/node/index.ts';
import type { TransferMessage, TransferResult } from '../src/protocol/worker.ts';
import { memoryJournal, TransferCalls, WorkerLink, WorkerSide, workerSocketPair } from '../src/wire/worker.ts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

const order = {
  kind: 'collect',
  path: '/v1/machines/transfers/abcdefgh',
  token: 't'.repeat(43),
  branch: 'lane/x',
  base: 'a'.repeat(40),
  maxBytes: 1024,
} as const;

async function pair(onTransfer?: (order: TransferMessage) => Promise<TransferResult>) {
  const root = await mkdtemp(path.join(tmpdir(), 'cc-transfer-'));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const seen: TransferMessage[] = [];
  const side = await WorkerSide.start({
    journal: memoryJournal(),
    createHost: (open) => createNodeToolHost({ root: open.root, env: process.env, permissions: { mode: 'plan' } }),
    ...(onTransfer === undefined
      ? {}
      : {
          onTransfer: (message: TransferMessage) => {
            seen.push(message);
            return onTransfer(message);
          },
        }),
  });
  const link = new WorkerLink();
  const [hubEnd, workerEnd] = workerSocketPair();
  link.attach(hubEnd);
  side.attach(workerEnd);
  cleanups.push(async () => {
    link.close();
    await side.close();
  });
  const session = await link.openSession('s1', root, 'plan');
  return { link, side, session, seen };
}

describe('worker wire: transfer', () => {
  it('the worker’s answer comes back to the session and order that asked', async () => {
    const { link, seen } = await pair((message) =>
      Promise.resolve({ ok: true, head: 'b'.repeat(40), size: 9, sha256: message.kind === 'collect' ? 'c' : '' }),
    );
    expect(await link.transfer('s1', order)).toEqual({ ok: true, head: 'b'.repeat(40), size: 9, sha256: 'c' });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ type: 'transfer', s: 's1', kind: 'collect', branch: 'lane/x' });
  });

  it('a failure, a worker that does not sync and an unknown session are refusals, never hangs', async () => {
    const failing = await pair(() => Promise.reject(new Error('git bundle failed: no')));
    expect(await failing.link.transfer('s1', order)).toEqual({ ok: false, error: 'git bundle failed: no' });
    expect(await failing.link.transfer('nope', order)).toEqual({ ok: false, error: 'no such session' });
    const plain = await pair();
    expect(await plain.link.transfer('s1', order)).toEqual({ ok: false, error: 'this worker does not sync' });
  });

  it('ending the session settles a transfer still running; a timeout settles one never answered', async () => {
    const { link, session } = await pair(() => new Promise<TransferResult>(() => undefined));
    const running = link.transfer('s1', order);
    session.end('cancelled');
    expect(await running).toEqual({ ok: false, error: 'the session ended' });
    const other = await pair(() => new Promise<TransferResult>(() => undefined));
    expect(await other.link.transfer('s1', order, 50)).toMatchObject({ ok: false });
  });

  it('an answer for another session or an id never sent changes nothing', () => {
    const calls = new TransferCalls();
    const sent: string[] = [];
    let result: TransferResult | null = null;
    void calls
      .send('s1', order, (frame) => sent.push(frame), 10_000)
      .then((answer) => {
        result = answer;
      });
    const { id } = JSON.parse(sent[0] ?? '{}') as { id: string };
    calls.settle({ type: 'transfer.result', s: 's2', id, ok: true, head: 'x' });
    calls.settle({ type: 'transfer.result', s: 's1', id: 'forged', ok: true, head: 'x' });
    expect(result).toBeNull();
    calls.dropSession('s1');
  });
});
