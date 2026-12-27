/**
 * The hub's checks of what a WORKER sends it beyond a session's tool-host messages (those are ./validate.ts's, run by
 * the session's client): the connection's own frames (`resume`, `session.close`, `transfer.result`) and protocol
 * 1.5's device-level tree frames (`tree.inventory`, `tree.result`). A worker is untrusted input to the hub, however it
 * was paired (hub-linked workers, 2026-11-21): every field is
 * checked for shape AND size, an unknown field is refused, and nothing is kept past its bound.
 *
 *  - `checkUpFrame` runs first on EVERY frame: a JSON object (never null, an array or a scalar), at most
 *    UP_FRAME_MAX_DEPTH levels and UP_FRAME_MAX_NODES values deep, a short string `type`, and an `s` that is a short
 *    string when present. It walks iteratively (a deeply nested frame cannot exhaust the stack).
 *  - each parser answers the typed frame or throws `protocol_error` (`details.path`); the link then closes the socket
 *    (packages/tool-host/src/wire/worker-hub.ts). A malformed TREE REPORT inside an inventory is dropped (and the
 *    inventory then counts as incomplete, so the hub marks nothing missing on it), never trusted.
 *
 * Hand-written and dependency-free like ./validate-worker.ts, so the Rust host can mirror it.
 */
import { ToolFailure } from './errors.ts';
import type { ResumeEntry, SessionCloseReason, TransferResultMessage } from './worker.ts';
import {
  TREE_INVENTORY_MAX,
  TREE_REFUSALS,
  type TreeInventoryMessage,
  type TreeOp,
  type TreeRefusal,
  type TreeReport,
  type TreeResultMessage,
} from './worker-trees.ts';

/** The deepest a worker frame may nest (objects and arrays). */
export const UP_FRAME_MAX_DEPTH = 32;
/** The most values one worker frame may hold (every object, array, string, number…). */
export const UP_FRAME_MAX_NODES = 200_000;
/** The most entries a `resume` may list (calls in flight across every session of one worker). */
export const RESUME_MAX_ENTRIES = 10_000;
/** The most projects an inventory's `inputSources` may name. */
export const INPUT_SOURCES_MAX = 1_000;
/** The most missing inputs one tree report names. */
export const MISSING_INPUTS_MAX = 64;

type Raw = Readonly<Record<string, unknown>>;

function bad(path: string, message: string): never {
  throw new ToolFailure('protocol_error', `${path}: ${message}`, { path });
}

const ID = 200;
const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const SHA256 = /^[0-9a-f]{64}$/;
const isRecord = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && !value.includes('\0');
const count = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;

function onlyKeys(raw: Raw, allowed: readonly string[], at: string): void {
  for (const key of Object.keys(raw))
    if (!allowed.includes(key)) bad(at === '' ? key : `${at}.${key}`, 'unknown field');
}

/**
 * The envelope every worker frame must have: an object within the depth and size bounds, with a `type` (and an `s`
 * when present) that is a short string. Answers it typed loosely; throws `protocol_error` otherwise.
 */
export function checkUpFrame(value: unknown): Raw & { readonly type: string } {
  if (!isRecord(value)) bad('frame', 'expected an object');
  let nodes = 0;
  const stack: { readonly value: unknown; readonly depth: number }[] = [{ value, depth: 1 }];
  while (stack.length > 0) {
    const next = stack.pop() as { readonly value: unknown; readonly depth: number };
    nodes += 1;
    if (nodes > UP_FRAME_MAX_NODES) bad('frame', 'too many values');
    if (typeof next.value !== 'object' || next.value === null) continue;
    if (next.depth > UP_FRAME_MAX_DEPTH) bad('frame', 'nested too deeply');
    const children = Array.isArray(next.value) ? next.value : Object.values(next.value as Raw);
    for (const child of children) stack.push({ value: child, depth: next.depth + 1 });
  }
  if (!str(value['type'], 40)) bad('type', 'expected a frame type');
  if (value['s'] !== undefined && !str(value['s'], ID)) bad('s', 'expected a session id');
  return value as Raw & { readonly type: string };
}

const RESUME_STATES = ['running', 'done', 'lost'] as const;

/** `resume`: the worker's journal after a (re)connect. */
export function parseResume(raw: Raw): readonly ResumeEntry[] {
  onlyKeys(raw, ['type', 'entries'], '');
  const entries = raw['entries'];
  if (entries === undefined) return [];
  if (!Array.isArray(entries) || entries.length > RESUME_MAX_ENTRIES) bad('entries', 'expected a bounded list');
  return entries.map((entry: unknown, index): ResumeEntry => {
    const at = `entries.${String(index)}`;
    if (!isRecord(entry)) bad(at, 'expected an object');
    onlyKeys(entry, ['s', 'id', 'state'], at);
    const { s, id, state } = entry;
    if (!str(s, ID) || !str(id, ID)) bad(at, 'expected s and id');
    if (!(RESUME_STATES as readonly unknown[]).includes(state)) bad(`${at}.state`, 'expected running, done or lost');
    return { s, id, state: state as ResumeEntry['state'] };
  });
}

const CLOSE_REASONS: readonly SessionCloseReason[] = ['done', 'cancelled', 'revoked', 'worker_shutdown', 'error'];

/** `session.close`: the worker ended a session (an unknown reason reads as `error`, a malformed frame throws). */
export function parseSessionClose(raw: Raw): { readonly s: string; readonly reason: SessionCloseReason } {
  onlyKeys(raw, ['type', 's', 'reason'], '');
  const { s, reason } = raw;
  if (!str(s, ID)) bad('s', 'expected a session id');
  if (reason !== undefined && typeof reason !== 'string') bad('reason', 'expected a reason');
  return {
    s,
    reason: (CLOSE_REASONS as readonly unknown[]).includes(reason) ? (reason as SessionCloseReason) : 'error',
  };
}

/** `transfer.result`: a sync or collect answered. */
export function parseTransferResult(raw: Raw): TransferResultMessage {
  const { s, id, ok } = raw;
  if (!str(s, ID) || !str(id, ID)) bad('id', 'expected s and id');
  if (ok === true) {
    onlyKeys(raw, ['type', 's', 'id', 'ok', 'head', 'size', 'sha256'], '');
    const { head, size, sha256 } = raw;
    if (typeof head !== 'string' || !COMMIT.test(head)) bad('head', 'expected a commit');
    if (size !== undefined && !count(size, Number.MAX_SAFE_INTEGER)) bad('size', 'expected a byte count');
    // Hex of at most a SHA-256 (the hub checks the bundle's own hash against it where it matters; empty: none).
    if (sha256 !== undefined && (typeof sha256 !== 'string' || !/^[0-9a-f]{0,64}$/.test(sha256)))
      bad('sha256', 'malformed');
    return {
      type: 'transfer.result',
      s,
      id,
      ok: true,
      head,
      ...(size === undefined ? {} : { size }),
      ...(sha256 === undefined ? {} : { sha256 }),
    };
  }
  if (ok !== false) bad('ok', 'expected a boolean');
  onlyKeys(raw, ['type', 's', 'id', 'ok', 'error'], '');
  const error = raw['error'];
  if (typeof error !== 'string' || error.length > 2_000) bad('error', 'expected a message');
  return { type: 'transfer.result', s, id, ok: false, error };
}

const REPORT_KEYS = [
  'treeId',
  'projectId',
  'laneId',
  'folder',
  'branch',
  'head',
  'syncedCommit',
  'dirtyFiles',
  'aheadOfSynced',
  'missingInputs',
] as const;

const strOrNull = (value: unknown, max: number): value is string | null => value === null || str(value, max);
const commitOrNull = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && COMMIT.test(value));

/** One tree report, or null when ANY field is malformed or unknown (it is dropped, never trusted). */
export function parseStrictTreeReport(raw: unknown): TreeReport | null {
  if (!isRecord(raw)) return null;
  if (Object.keys(raw).some((key) => !(REPORT_KEYS as readonly string[]).includes(key))) return null;
  const { treeId, projectId, laneId, folder, branch, head, syncedCommit, dirtyFiles, aheadOfSynced, missingInputs } =
    raw;
  if (!strOrNull(treeId, ID) || !strOrNull(projectId, ID) || !strOrNull(laneId, ID)) return null;
  if (!str(folder, 4_096) || !strOrNull(branch, 250) || !commitOrNull(head) || !commitOrNull(syncedCommit)) return null;
  if (!count(dirtyFiles, 10_000_000) || !(aheadOfSynced === null || count(aheadOfSynced, 10_000_000))) return null;
  const missing = missingInputs ?? [];
  if (!Array.isArray(missing) || missing.length > MISSING_INPUTS_MAX || !missing.every((each) => str(each, 1_000)))
    return null;
  return {
    treeId,
    projectId,
    laneId,
    folder,
    branch,
    head,
    syncedCommit,
    dirtyFiles,
    aheadOfSynced,
    missingInputs: missing,
  };
}

/** `tree.inventory`: the device's complete list (bounded), its malformed reports dropped (then not complete). */
export function parseTreeInventoryFrame(raw: Raw): TreeInventoryMessage {
  onlyKeys(raw, ['type', 'trees', 'complete', 'inputSources'], '');
  const { trees, complete, inputSources } = raw;
  if (!Array.isArray(trees) || trees.length > TREE_INVENTORY_MAX) bad('trees', 'expected a bounded list');
  if (typeof complete !== 'boolean') bad('complete', 'expected a boolean');
  const sources: Record<string, boolean> = {};
  if (inputSources !== undefined) {
    if (!isRecord(inputSources)) bad('inputSources', 'expected an object');
    const entries = Object.entries(inputSources);
    if (entries.length > INPUT_SOURCES_MAX) bad('inputSources', 'too many projects');
    for (const [key, value] of entries) {
      if (!str(key, ID) || typeof value !== 'boolean') bad('inputSources', 'expected project id → boolean');
      sources[key] = value;
    }
  }
  const kept = trees.map(parseStrictTreeReport).filter((tree): tree is TreeReport => tree !== null);
  return {
    type: 'tree.inventory',
    trees: kept,
    // A list that lost an entry is not complete: the hub then marks nothing missing on it.
    complete: complete && kept.length === trees.length,
    inputSources: sources,
  };
}

const TREE_OPS: readonly TreeOp[] = ['create', 'sync', 'push', 'wipe'];

/**
 * `tree.result`: one order answered. A tree report in it that does not check out is DROPPED (`tree: null`), and so is
 * a malformed `branch`, never the whole frame (review F3): the device builds both from values a session can change
 * inside the tree (its branch name, the tree's `cuck.*` git config), so a bad one must not close the worker's socket
 * and every session on it again on each retry. The hub then reads the order as answered without a report, the way a
 * `tree.inventory` drops a bad report.
 */
export function parseTreeResultFrame(raw: Raw): TreeResultMessage {
  const { id, treeId, op, ok } = raw;
  if (!str(id, ID) || !str(treeId, ID)) bad('id', 'expected id and treeId');
  if (!(TREE_OPS as readonly unknown[]).includes(op)) bad('op', 'expected create, sync, push or wipe');
  const head = { type: 'tree.result' as const, id, treeId, op: op as TreeOp };
  if (ok === false) {
    onlyKeys(raw, ['type', 'id', 'treeId', 'op', 'ok', 'reason', 'error'], '');
    const { reason, error } = raw;
    if (!(TREE_REFUSALS as readonly unknown[]).includes(reason)) bad('reason', 'expected a tree refusal');
    if (typeof error !== 'string' || error.length > 2_000) bad('error', 'expected a message');
    return { ...head, ok: false, reason: reason as TreeRefusal, error };
  }
  if (ok !== true) bad('ok', 'expected a boolean');
  onlyKeys(
    raw,
    [
      'type',
      'id',
      'treeId',
      'op',
      'ok',
      'tree',
      'fetched',
      'fastForwarded',
      'size',
      'sha256',
      'branch',
      'linkedInputs',
    ],
    '',
  );
  const { tree, fetched, fastForwarded, size, sha256, branch, linkedInputs } = raw;
  const report = tree === null || tree === undefined ? null : parseStrictTreeReport(tree);
  if (fetched !== undefined && !count(fetched, 10_000_000)) bad('fetched', 'expected a count');
  if (fastForwarded !== undefined && typeof fastForwarded !== 'boolean') bad('fastForwarded', 'expected a boolean');
  if (size !== undefined && !count(size, Number.MAX_SAFE_INTEGER)) bad('size', 'expected a byte count');
  if (sha256 !== undefined && (typeof sha256 !== 'string' || !SHA256.test(sha256))) bad('sha256', 'malformed');
  const goodBranch = branch !== undefined && str(branch, 250) ? branch : undefined;
  if (
    linkedInputs !== undefined &&
    (!Array.isArray(linkedInputs) ||
      linkedInputs.length > MISSING_INPUTS_MAX ||
      !linkedInputs.every((each) => str(each, 1_000)))
  )
    bad('linkedInputs', 'expected a bounded list of paths');
  return {
    ...head,
    ok: true,
    tree: report,
    ...(fetched === undefined ? {} : { fetched }),
    ...(fastForwarded === undefined ? {} : { fastForwarded }),
    ...(size === undefined ? {} : { size }),
    ...(sha256 === undefined ? {} : { sha256 }),
    ...(goodBranch === undefined ? {} : { branch: goodBranch }),
    ...(linkedInputs === undefined ? {} : { linkedInputs }),
  };
}
