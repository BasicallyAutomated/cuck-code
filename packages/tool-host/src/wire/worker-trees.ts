/**
 * Working trees on the wire (protocol 1.5, ../protocol/worker-trees.ts): the hub's side of the device-level tree
 * orders (`tree.create`, `tree.sync`, `tree.push`, `tree.wipe`), each answered by one `tree.result` under the order's
 * id. They belong to the device, not a session: no `s`, and they do not end with a lease. An answer that never comes
 * settles as a refusal, never as a hang; a dropped connection settles every order it carried with
 * `TREE_DISCONNECTED`, so the caller can put a durable operation back in its queue (the device may or may not have
 * done it: its next `tree.inventory` says which).
 */
import {
  TREE_REFUSALS,
  type TreeCreateMessage,
  type TreeInventoryMessage,
  type TreeOp,
  type TreePushMessage,
  type TreeReport,
  type TreeResult,
  type TreeSyncMessage,
  type TreeWipeMessage,
} from '../protocol/worker-trees.ts';

/** An order the hub sends a device. */
export type TreeOrder = TreeCreateMessage | TreeSyncMessage | TreePushMessage | TreeWipeMessage;

/** Long enough for a large bundle over a slow link (a create or a push moves one). */
export const TREE_TIMEOUT_MS = 30 * 60 * 1000;
/** The error a tree order settles with when its connection dropped before the answer. */
export const TREE_DISCONNECTED = 'the device disconnected before it answered';

interface Pending {
  readonly op: TreeOp;
  readonly treeId: string;
  readonly settle: (result: TreeResult) => void;
}

const isStr = (value: unknown): value is string => typeof value === 'string';
const strOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** One tree report from a device, or null when it is malformed (it is dropped, never trusted). */
export function parseTreeReport(raw: unknown): TreeReport | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Readonly<Record<string, unknown>>;
  if (!isStr(r['folder']) || r['folder'].length === 0 || r['folder'].length > 4096) return null;
  const dirty = count(r['dirtyFiles']);
  if (dirty === null) return null;
  const missing = Array.isArray(r['missingInputs']) ? r['missingInputs'].filter(isStr).slice(0, 64) : [];
  return {
    treeId: strOrNull(r['treeId']),
    projectId: strOrNull(r['projectId']),
    laneId: strOrNull(r['laneId']),
    folder: r['folder'],
    branch: strOrNull(r['branch']),
    head: strOrNull(r['head']),
    syncedCommit: strOrNull(r['syncedCommit']),
    dirtyFiles: dirty,
    aheadOfSynced: count(r['aheadOfSynced']),
    missingInputs: missing,
  };
}

/** A device's `tree.inventory`, its malformed entries dropped. */
export function parseTreeInventory(raw: Readonly<Record<string, unknown>>): TreeInventoryMessage {
  const trees = Array.isArray(raw['trees']) ? raw['trees'].map(parseTreeReport) : [];
  const sources = raw['inputSources'];
  const inputSources: Record<string, boolean> = {};
  if (typeof sources === 'object' && sources !== null)
    for (const [key, value] of Object.entries(sources)) if (typeof value === 'boolean') inputSources[key] = value;
  const kept = trees.filter((tree): tree is TreeReport => tree !== null);
  return {
    type: 'tree.inventory',
    trees: kept,
    // A list that lost an entry is not complete: the hub then marks nothing missing on it.
    complete: raw['complete'] === true && kept.length === trees.length,
    inputSources,
  };
}

/** The tree orders a link is waiting on. */
export class TreeCalls {
  readonly #pending = new Map<string, Pending>();

  /** Sends `order` (a control frame through `send`) and answers the device's `tree.result`. */
  send(order: TreeOrder, send: (frame: string) => void, timeoutMs = TREE_TIMEOUT_MS): Promise<TreeResult> {
    if (this.#pending.has(order.id))
      return Promise.resolve({ ok: false, reason: 'error', error: `order ${order.id} is already waiting` });
    const op = order.type.slice('tree.'.length) as TreeOp;
    return new Promise<TreeResult>((resolve) => {
      const timer = setTimeout(() => {
        this.#finish(order.id, { ok: false, reason: 'error', error: 'the device did not answer in time' });
      }, timeoutMs);
      this.#pending.set(order.id, {
        op,
        treeId: order.treeId,
        settle: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
      });
      send(JSON.stringify(order));
    });
  }

  /** A `tree.result` from the device (an unknown id, or one for another tree or op, is ignored). */
  settle(message: Readonly<Record<string, unknown>>): void {
    const id = message['id'];
    if (!isStr(id)) return;
    const pending = this.#pending.get(id);
    if (pending === undefined || message['treeId'] !== pending.treeId || message['op'] !== pending.op) return;
    if (message['ok'] === true) {
      const tree = message['tree'] === null ? null : parseTreeReport(message['tree']);
      if (tree === null && message['tree'] !== null) {
        this.#finish(id, { ok: false, reason: 'error', error: 'the device sent a malformed tree' });
        return;
      }
      const linked = Array.isArray(message['linkedInputs']) ? message['linkedInputs'].filter(isStr) : undefined;
      this.#finish(id, {
        ok: true,
        tree,
        ...(count(message['fetched']) === null ? {} : { fetched: count(message['fetched']) ?? 0 }),
        ...(typeof message['fastForwarded'] === 'boolean' ? { fastForwarded: message['fastForwarded'] } : {}),
        ...(count(message['size']) === null ? {} : { size: count(message['size']) ?? 0 }),
        ...(isStr(message['sha256']) ? { sha256: message['sha256'] } : {}),
        ...(isStr(message['branch']) ? { branch: message['branch'] } : {}),
        ...(linked === undefined ? {} : { linkedInputs: linked }),
      });
      return;
    }
    const reason = (TREE_REFUSALS as readonly unknown[]).includes(message['reason'])
      ? (message['reason'] as (typeof TREE_REFUSALS)[number])
      : 'error';
    const error = isStr(message['error']) ? message['error'].slice(0, 500) : 'bad tree result';
    this.#finish(id, { ok: false, reason, error });
  }

  /** The connection dropped: every order it carried settles with TREE_DISCONNECTED. */
  dropAll(): void {
    for (const id of [...this.#pending.keys()])
      this.#finish(id, { ok: false, reason: 'error', error: TREE_DISCONNECTED });
  }

  #finish(id: string, result: TreeResult): void {
    const pending = this.#pending.get(id);
    if (pending === undefined) return;
    this.#pending.delete(id);
    pending.settle(result);
  }
}
