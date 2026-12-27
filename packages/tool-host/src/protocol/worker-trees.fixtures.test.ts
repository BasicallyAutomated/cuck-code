import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseTreeInventory, TreeCalls, type TreeOrder } from '../wire/worker-trees.ts';
import { FRAMES_ADDED_IN_1_5 } from './negotiate.ts';
import { TREE_BASE_FRAMES, TREE_TRANSFER_FRAMES, type TreeResult } from './worker-trees.ts';

/**
 * The shared examples of every 1.5 frame (./worker-trees.fixtures.json). The Rust worker
 * (src-tauri/tool-host/src/protocol15_tests.rs) runs the same file: it decodes the orders and writes its own frames
 * equal to the worker examples, so the two sides cannot drift apart unnoticed.
 */
const FIXTURES = JSON.parse(readFileSync(new URL('./worker-trees.fixtures.json', import.meta.url), 'utf8')) as {
  readonly orders: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly worker: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
};

/** Every field each order type carries (the interfaces in ./worker-trees.ts). */
const ORDER_KEYS: Readonly<Record<TreeOrder['type'], readonly string[]>> = {
  'tree.create': [
    'type',
    'id',
    'treeId',
    'projectId',
    'folder',
    'branch',
    'base',
    'head',
    'path',
    'token',
    'size',
    'sha256',
    'inputs',
    'source',
  ],
  'tree.sync': ['type', 'id', 'treeId', 'branch', 'from', 'head', 'path', 'token', 'size', 'sha256', 'fastForward'],
  'tree.push': ['type', 'id', 'treeId', 'branch', 'base', 'maxBytes', 'path', 'token', 'wip'],
  'tree.wipe': ['type', 'id', 'treeId', 'discard', 'expectHead'],
};

describe('the shared 1.5 frame examples', () => {
  it('has one example of every order with exactly its fields', () => {
    expect(Object.keys(FIXTURES.orders).sort()).toEqual(Object.keys(ORDER_KEYS).sort());
    for (const [type, keys] of Object.entries(ORDER_KEYS))
      expect(Object.keys(FIXTURES.orders[type] ?? {}).sort(), type).toEqual([...keys].sort());
    expect(FRAMES_ADDED_IN_1_5.length).toBe(TREE_BASE_FRAMES.length + TREE_TRANSFER_FRAMES.length);
  });

  it('reads the inventory example whole with the hub’s parser', () => {
    const inventory = FIXTURES.worker['tree.inventory'] ?? {};
    const parsed = parseTreeInventory(inventory);
    expect(parsed).toEqual(inventory);
    expect(parsed.complete).toBe(true);
  });

  it('settles every result example with the hub’s reader', async () => {
    for (const [name, frame] of Object.entries(FIXTURES.worker)) {
      if (frame['type'] !== 'tree.result') continue;
      const calls = new TreeCalls();
      const order = Object.values(FIXTURES.orders).find((o) => o['type'] === `tree.${String(frame['op'])}`);
      const settled: Promise<TreeResult> = calls.send(order as unknown as TreeOrder, () => undefined, 60_000);
      calls.settle(frame);
      const { type: _type, id: _id, treeId: _treeId, op: _op, ...result } = frame;
      expect(await settled, name).toEqual(result);
    }
  });
});
