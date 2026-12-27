/**
 * Fuzz (fast-check) of everything a WORKER sends the hub outside a session's tool-host messages (hub-linked workers,
 * W3: "everything a worker sends back is untrusted"): packages/tool-host/src/protocol/validate-worker-up.ts and the
 * hub's receive path, packages/tool-host/src/wire/worker-hub.ts.
 *
 *  - The parsers, given thousands of malformed, oversized and deeply nested values (random JSON, valid frames with
 *    one field broken or one key added, strings past their bounds, lists past theirs), either answer a frame whose
 *    every field is within its bound, or throw `protocol_error`: never another error, never anything unbounded.
 *  - The link, given the same as raw text frames on a live socket, never throws out of its socket listener (a throw
 *    there would take the whole engine down), hands its listeners only bounded inventories, and closes the socket on
 *    a frame that does not check out (the worker reconnects and resumes). `null`, `[]`, `7` and a 10 000-deep array
 *    each close it: before this check `null` threw a TypeError straight out of the listener.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ToolFailure } from '../../../packages/tool-host/src/protocol/errors.ts';
import {
  checkUpFrame,
  MISSING_INPUTS_MAX,
  parseResume,
  parseSessionClose,
  parseTransferResult,
  parseTreeInventoryFrame,
  parseTreeResultFrame,
  RESUME_MAX_ENTRIES,
  UP_FRAME_MAX_DEPTH,
} from '../../../packages/tool-host/src/protocol/validate-worker-up.ts';
import {
  TREE_INVENTORY_MAX,
  type TreeInventoryMessage,
} from '../../../packages/tool-host/src/protocol/worker-trees.ts';
import { WorkerLink } from '../../../packages/tool-host/src/wire/worker-hub.ts';
import type { WorkerSocket } from '../../../packages/tool-host/src/wire/worker-mux.ts';

const RUNS = 3_000;
const COMMIT = 'a'.repeat(40);

const report = {
  treeId: 't1',
  projectId: 'p1',
  laneId: null,
  folder: '/srv/trees/p1/feat_x',
  branch: 'feat/x',
  head: COMMIT,
  syncedCommit: COMMIT,
  dirtyFiles: 0,
  aheadOfSynced: 0,
  missingInputs: [],
};
const inventory = { type: 'tree.inventory', trees: [report], complete: true, inputSources: { p1: true } };
const treeResult = { type: 'tree.result', id: 'o1', treeId: 't1', op: 'create', ok: true, tree: report };
const resume = { type: 'resume', entries: [{ s: 's1', id: 'c1', state: 'running' }] };
const close = { type: 'session.close', s: 's1', reason: 'done' };
const transfer = { type: 'transfer.result', s: 's1', id: 'x1', ok: true, head: COMMIT, size: 10 };
const VALID: readonly Record<string, unknown>[] = [inventory, treeResult, resume, close, transfer];

/** Something a field could wrongly hold: another type, an oversized string or list, a deep nest, a NUL. */
const junk = fc.oneof(
  fc.anything({ maxDepth: 3 }),
  fc.constant('x'.repeat(5_000)),
  fc.constant('a\0b'),
  fc.constant(Array.from({ length: 600 }, () => report)),
  fc.constant(null),
  fc.integer(),
  fc.double(),
);

/** A valid frame with ONE field replaced by junk, or one unknown key added. */
const broken = fc
  .tuple(fc.constantFrom(...VALID), fc.boolean(), junk, fc.string({ maxLength: 12 }))
  .map(([frame, addKey, value, key]) => {
    const keys = Object.keys(frame).filter((name) => name !== 'type');
    const target = addKey ? `x_${key}` : (keys[Math.abs(key.length) % keys.length] ?? 'type');
    return { ...frame, [target]: value };
  });

/** A frame named like one of ours with arbitrary content. */
const named = fc
  .tuple(
    fc.constantFrom('tree.inventory', 'tree.result', 'resume', 'session.close', 'transfer.result'),
    fc.dictionary(fc.string({ maxLength: 10 }), junk, { maxKeys: 6 }),
  )
  .map(([type, rest]) => ({ ...rest, type }));

const anyValue = fc.oneof(fc.anything({ maxDepth: 6 }), broken, named);

function parseAny(value: unknown): unknown {
  const frame = checkUpFrame(value);
  switch (frame.type) {
    case 'tree.inventory':
      return parseTreeInventoryFrame(frame);
    case 'tree.result':
      return parseTreeResultFrame(frame);
    case 'resume':
      return parseResume(frame);
    case 'session.close':
      return parseSessionClose(frame);
    case 'transfer.result':
      return parseTransferResult(frame);
    default:
      return frame;
  }
}

/** Every string and list in `value` within the parsers' bounds (the largest is a 4096-character folder). */
function bounded(value: unknown, depth = 0): boolean {
  if (depth > UP_FRAME_MAX_DEPTH) return false;
  if (typeof value === 'string') return value.length <= 4_096 && !value.includes('\0');
  if (Array.isArray(value))
    return (
      value.length <= Math.max(TREE_INVENTORY_MAX, RESUME_MAX_ENTRIES) && value.every((v) => bounded(v, depth + 1))
    );
  if (typeof value === 'object' && value !== null) return Object.values(value).every((v) => bounded(v, depth + 1));
  return true;
}

describe('the hub’s checks of worker frames (fuzz)', () => {
  it('a parser answers a bounded frame or throws protocol_error, never anything else', () => {
    fc.assert(
      fc.property(anyValue, (value) => {
        let answer: unknown;
        try {
          answer = parseAny(value);
        } catch (error) {
          expect(error).toBeInstanceOf(ToolFailure);
          expect((error as ToolFailure).error.code).toBe('protocol_error');
          return;
        }
        // An unknown type passes the envelope only (the session's client checks it); ours must be bounded.
        const type = (value as { type?: unknown }).type;
        if (['tree.inventory', 'tree.result', 'resume', 'session.close', 'transfer.result'].includes(String(type)))
          expect(bounded(answer)).toBe(true);
      }),
      { numRuns: RUNS, seed: 20261121 },
    );
  });

  it('a broken valid frame is never accepted as given: refused, or (an inventory) its bad tree dropped', () => {
    fc.assert(
      fc.property(broken, (value) => {
        let answer: unknown;
        try {
          answer = parseAny(value);
        } catch {
          return;
        }
        // The leniencies: an inventory drops a malformed tree report and then counts as incomplete; a tree.result drops
        // its malformed report or branch (both checked bounded below).
        if (value['type'] === 'tree.inventory') {
          const parsed = answer as TreeInventoryMessage;
          expect(parsed.trees.length <= TREE_INVENTORY_MAX).toBe(true);
          for (const tree of parsed.trees) expect(tree.missingInputs.length <= MISSING_INPUTS_MAX).toBe(true);
          if (parsed.complete) expect(parsed.trees).toHaveLength((value['trees'] as unknown[]).length);
          return;
        }
        // Anything else that parsed must have been a junk value the field legitimately takes (e.g. reason: null
        // reads as error); it is still bounded.
        expect(bounded(answer)).toBe(true);
      }),
      { numRuns: RUNS, seed: 7 },
    );
  });

  it('the valid frames parse (the control)', () => {
    for (const frame of VALID) expect(() => parseAny(frame)).not.toThrow();
    expect((parseAny(inventory) as TreeInventoryMessage).complete).toBe(true);
  });

  it('refuses frames past their bounds, and a deep nest without exhausting the stack', () => {
    expect(() =>
      parseAny({ ...inventory, trees: Array.from({ length: TREE_INVENTORY_MAX + 1 }, () => report) }),
    ).toThrow(ToolFailure);
    expect(() =>
      parseAny({ type: 'resume', entries: Array.from({ length: RESUME_MAX_ENTRIES + 1 }, () => resume.entries[0]) }),
    ).toThrow(ToolFailure);
    let deep: unknown = 1;
    for (let i = 0; i < 100_000; i += 1) deep = [deep];
    expect(() => checkUpFrame({ type: 'resume', entries: deep })).toThrow(/nested too deeply/);
  });

  it('review F3: a bad tree report or branch in tree.result is dropped, never a protocol error that closes the socket', () => {
    const long = parseAny({ ...treeResult, tree: { ...report, folder: 'x'.repeat(4_097) } }) as { tree: unknown };
    expect(long.tree).toBeNull();
    // The values a session can change inside the tree: its branch, the tree's cuck.* config.
    const branchy = parseAny({
      ...treeResult,
      op: 'push',
      branch: 'b'.repeat(300),
      tree: { ...report, branch: 'b'.repeat(300) },
    }) as { tree: unknown; branch?: unknown };
    expect(branchy.tree).toBeNull();
    expect(branchy.branch).toBeUndefined();
    const garbage = parseAny({ ...treeResult, tree: { ...report, syncedCommit: 'not a commit' } }) as { tree: unknown };
    expect(garbage.tree).toBeNull();
    // A good report still comes through whole.
    expect((parseAny(treeResult) as { tree: unknown }).tree).toEqual(report);
  });
});

/** A socket the test drives: what the link listens to, and whether it closed it. */
function fakeSocket() {
  const texts: ((frame: string) => void)[] = [];
  let closed = false;
  const socket: WorkerSocket = {
    sendText: () => Promise.resolve(),
    sendBinary: () => Promise.resolve(),
    onText: (listener) => void texts.push(listener),
    onBinary: () => undefined,
    onClose: () => undefined,
    close: () => {
      closed = true;
    },
  };
  const send = (text: string): void => {
    for (const listener of texts) listener(text);
  };
  return { socket, send, closed: () => closed };
}

function liveLink() {
  const link = new WorkerLink();
  const fake = fakeSocket();
  const inventories: TreeInventoryMessage[] = [];
  link.onTreeInventory((received) => inventories.push(received));
  link.attach(fake.socket, { protocol: '1.5', frames: ['tree.inventory', 'tree.wipe', 'tree.result'] });
  fake.send(JSON.stringify({ type: 'resume', entries: [] }));
  return { link, fake, inventories };
}

describe('the hub’s receive path (fuzz)', () => {
  it('never throws out of the socket listener, and hands on only bounded inventories', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          anyValue.map((value) => JSON.stringify([value]).slice(1, -1)),
          fc.string({ maxLength: 200 }),
          fc.constantFrom('null', '[]', '7', '"x"', '{', '{"type":7}', `${'['.repeat(10_000)}${']'.repeat(10_000)}`),
        ),
        (text) => {
          const { link, fake, inventories } = liveLink();
          expect(() => {
            fake.send(text);
          }).not.toThrow();
          for (const received of inventories) expect(bounded(received)).toBe(true);
          link.close();
        },
      ),
      { numRuns: RUNS, seed: 42 },
    );
  });

  it('closes the socket on a frame that is not an object (null threw a TypeError before)', () => {
    for (const text of ['null', '[]', '7', `${'['.repeat(10_000)}${']'.repeat(10_000)}`]) {
      const { link, fake } = liveLink();
      expect(() => {
        fake.send(text);
      }).not.toThrow();
      expect(fake.closed()).toBe(true);
      link.close();
    }
    // The control: a valid inventory reaches the listener and keeps the socket.
    const { link, fake, inventories } = liveLink();
    fake.send(JSON.stringify(inventory));
    expect(inventories).toHaveLength(1);
    expect(fake.closed()).toBe(false);
    link.close();
  });
});
