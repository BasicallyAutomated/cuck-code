/**
 * What the done gate (./gate.ts) remembers within a turn (round two, A5.44):
 *
 *  - the last verdict, handed to the task's end: when the gate passes a turn, nothing runs between it and the turn's
 *    end, so the known unknowns (./turn-end.ts › endOfTask) read the report the gate already has instead of verifying
 *    the same change twice. Keyed by the turn's own steps list (one per turn), one-shot, and only for the same files;
 *  - the last judgement per session and TREE (the changed files and their etags as they are now): `finish_task` and
 *    the stop gate share it, so an unchanged tree is never verified twice in a row, red or green;
 *  - the returns per turn: `finish_task`'s red answers count against the same `MAX_QUALITY_RETURNS` as the stop
 *    gate's, so calling it again and again is bounded like ending the turn again and again.
 */
import type { ToolHostPort } from '../ports.ts';
import type { Step } from '../types.ts';
import type { VerifierReport } from './index.ts';

interface Judged {
  readonly key: string;
  readonly report: VerifierReport;
}

const lastJudged = new WeakMap<readonly Step[], Judged>();

const keyOf = (changedPaths: readonly string[]): string => [...changedPaths].sort().join('\n');

export function rememberJudged(steps: readonly Step[], changedPaths: readonly string[], report: VerifierReport): void {
  lastJudged.set(steps, { key: keyOf(changedPaths), report });
}

/** The gate's report for exactly this turn and change, once; null otherwise. */
export function takeJudged(steps: readonly Step[] | undefined, changedPaths: readonly string[]): VerifierReport | null {
  if (steps === undefined) return null;
  const judged = lastJudged.get(steps);
  lastJudged.delete(steps);
  return judged?.key === keyOf(changedPaths) ? judged.report : null;
}

// ── per tree ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Past this many changed files the tree is not fingerprinted (each file is one `fs.stat`), and nothing is reused. */
export const MAX_KEYED_PATHS = 200;

/** Bounded maps: entries beyond this are dropped oldest first (a turn's state is small and short-lived). */
const MAX_ENTRIES = 500;

function bounded<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > MAX_ENTRIES) {
    const oldest = map.keys().next();
    if (oldest.done === true) break;
    map.delete(oldest.value);
  }
}

/**
 * The tree's fingerprint over `paths`: each path with its etag (or `absent`), sorted. Null when it cannot be taken
 * (no host, too many files, a stat that fails for another reason than a missing file).
 */
export async function treeKey(
  host: ToolHostPort | null,
  paths: readonly string[],
  signal: AbortSignal,
): Promise<string | null> {
  if (host === null || paths.length === 0 || paths.length > MAX_KEYED_PATHS) return null;
  const parts: string[] = [];
  for (const path of [...paths].sort()) {
    const stat = await host.call({ tool: 'fs.stat', input: { path } }, { signal }).catch(() => null);
    if (stat === null) return null;
    if (!stat.ok) {
      if (stat.error.code !== 'not_found') return null;
      parts.push(`${path}\0absent`);
    } else parts.push(`${path}\0${stat.output.etag ?? `${String(stat.output.size)}:${String(stat.output.mtimeMs)}`}`);
  }
  return parts.join('\n');
}

/**
 * The per-tree judgements and the per-turn returns, kept per OWNER (the harness's verifier: one per session reply on
 * a server), so two verifiers never share a judgement even when their sessions' ids or trees coincide.
 */
interface OwnerState {
  readonly byTree: Map<string, { readonly key: string; readonly value: unknown }>;
  readonly returns: Map<string, number>;
}

const owners = new WeakMap<object, OwnerState>();

function stateOf(owner: object): OwnerState {
  let state = owners.get(owner);
  if (state === undefined) {
    state = { byTree: new Map(), returns: new Map() };
    owners.set(owner, state);
  }
  return state;
}

export function rememberTree(owner: object, sessionId: string, key: string | null, value: unknown): void {
  const { byTree } = stateOf(owner);
  if (key === null) byTree.delete(sessionId);
  else bounded(byTree, sessionId, { key, value });
}

/** What was judged for this session at exactly this tree, or undefined. */
export function judgedAtTree(owner: object, sessionId: string, key: string | null): unknown {
  if (key === null) return undefined;
  const found = stateOf(owner).byTree.get(sessionId);
  return found?.key === key ? found.value : undefined;
}

// ── returns per turn ─────────────────────────────────────────────────────────────────────────────────────────

/** How many times `finish_task` answered red in this turn. */
export function finishReturnsOf(owner: object, turnKey: string): number {
  return stateOf(owner).returns.get(turnKey) ?? 0;
}

/** One more red `finish_task` answer in this turn; answers the new count. */
export function noteFinishReturn(owner: object, turnKey: string): number {
  const count = finishReturnsOf(owner, turnKey) + 1;
  bounded(stateOf(owner).returns, turnKey, count);
  return count;
}
