/**
 * The merge queue (one integrator, one integration branch): lanes merge in a BATCH with ONE targeted merge check for
 * the batch. A red is traced to its lanes by their files; a lane-caused red is reverted and the lane sent back (it is
 * blocked for the wave and named, never retried blind). Fragments are folded by the integrator here, never by a lane.
 *
 * Crash-safe: the batch's base is written before the first merge, a lane already merged is found by its merge commit
 * (`merge: lane <id> …`), and a send-back is written before its revert, so a re-run after a killed orchestrator merges
 * nothing twice and checks the whole batch against the same base.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { mergeCheck, type MergeCheckResult } from './checks.ts';
import { flowIn } from './process.ts';
import type { BuildProgramConfig } from './config.ts';
import {
  changedFiles,
  commitAll,
  git,
  gitTry,
  head,
  laneBranch,
  mergeCommitOf,
  readState,
  writeState,
  type MergeRecord,
  type ProgramState,
} from './git.ts';

const ID = ['-c', 'user.name=Build Program', '-c', 'user.email=build-program@localhost'];

/** Folds every lane fragment into the merged catalogs (keys added, never overwritten) and removes the fragments. */
export function foldFragments(root: string, config: BuildProgramConfig): readonly string[] {
  if (config.fragments === null) return [];
  const dir = path.join(root, config.fragments.dir);
  if (!existsSync(dir)) return [];
  const lanes = readdirSync(dir).filter((name) => !name.startsWith('.'));
  for (const lane of lanes) {
    for (const locale of config.fragments.locales) {
      const from = path.join(dir, lane, `${locale}.json`);
      if (!existsSync(from)) continue;
      const target = path.join(root, config.fragments.target, `${locale}.json`);
      const merged = existsSync(target) ? (JSON.parse(readFileSync(target, 'utf8')) as Record<string, string>) : {};
      const add = JSON.parse(readFileSync(from, 'utf8')) as Record<string, string>;
      for (const [key, value] of Object.entries(add)) if (!(key in merged)) merged[key] = value;
      const sorted = Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)));
      writeFileSync(target, `${JSON.stringify(sorted, null, 2)}\n`);
    }
    rmSync(path.join(dir, lane), { recursive: true, force: true });
  }
  if (lanes.length > 0) commitAll(root, `fold: string fragments of ${lanes.join(', ')}`);
  return lanes;
}

/** The lanes a red is traced to: those whose own files it read, narrowed to those its output names when it does. */
export function culprits(
  red: { readonly files: readonly string[]; readonly output: string },
  lanes: readonly { readonly lane: string; readonly files: readonly string[] }[],
): readonly string[] {
  const read = lanes.filter((lane) => lane.files.some((file) => red.files.includes(file)));
  const named = read.filter((lane) => lane.files.some((file) => red.output.includes(file)));
  return (named.length > 0 ? named : read).map((lane) => lane.lane);
}

function revertPending(root: string, config: BuildProgramConfig, state: ProgramState): ProgramState {
  const sentBack = state.sentBack.map((item) => {
    if (item.revert !== null) return item;
    const commit = mergeCommitOf(root, config.integration, item.lane);
    if (commit === null) return item;
    git(root, [...ID, 'revert', '--no-edit', '-m', '1', commit]);
    return { ...item, revert: head(root) };
  });
  const next = { ...state, sentBack };
  writeState(root, next);
  return next;
}

export function mergeBatch(
  root: string,
  config: BuildProgramConfig,
  lanes: readonly string[],
  linesOf: (lane: string) => readonly string[],
) {
  if (git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) !== config.integration)
    git(root, ['checkout', '-q', config.integration]);
  // The previous wave's later merges flow in first (an early-cut base keeps up with the wave it was cut from).
  flowIn(root, config);
  // A send-back written before a kill, its revert not yet made: make it first.
  let state = revertPending(root, config, readState(root));
  // `!<lane>`: still red after its pre-flight; it is sent back without merging.
  const held = lanes.filter((lane) => lane.startsWith('!')).map((lane) => lane.slice(1));
  const fresh = held.filter((lane) => !state.sentBack.some((item) => item.lane === lane));
  if (fresh.length > 0) {
    state = {
      ...state,
      sentBack: [
        ...state.sentBack,
        ...fresh.map((lane) => ({ lane, why: 'still red after its pre-flight', revert: null })),
      ],
    };
    writeState(root, state);
  }
  const blocked = new Set(state.sentBack.map((item) => item.lane));
  const wanted = lanes.filter((lane) => !lane.startsWith('!') && !blocked.has(lane));
  if (state.batch?.lanes.join() !== wanted.join()) {
    state = { ...state, batch: { base: head(root), lanes: wanted } };
    writeState(root, state);
  }
  const base = state.batch?.base ?? head(root);
  let records: MergeRecord[] = [];
  const conflicts: { lane: string; why: string; revert: string | null }[] = [];
  for (const lane of wanted) {
    const found = mergeCommitOf(root, config.integration, lane);
    if (found !== null) {
      records.push({ lane, commit: found, lines: linesOf(lane) });
      continue;
    }
    const message = `merge: lane ${lane} (${linesOf(lane).join(', ')})`;
    const merged = gitTry(root, [...ID, 'merge', '-q', '--no-ff', '-m', message, laneBranch(lane)]);
    if (!merged.ok) {
      gitTry(root, ['merge', '--abort']);
      conflicts.push({ lane, why: `conflict: ${merged.out.slice(-300)}`, revert: null });
      continue;
    }
    records.push({ lane, commit: head(root), lines: linesOf(lane) });
    if (process.env['BP_DRILL_PAUSE_AFTER_MERGE'] === lane) drillPause(root);
  }
  const db = path.join(root, '.lane', 'integration.db');
  if (config.database !== null && !existsSync(db)) {
    mkdirSync(path.dirname(db), { recursive: true });
    writeFileSync(db, readFileSync(path.join(root, config.database.template)));
  }
  const env = { ...process.env, BP_DB: config.database === null ? '' : db };
  const summary = (lanesIn: readonly MergeRecord[], result: MergeCheckResult) => ({
    lanes: lanesIn.map((record) => record.lane),
    green: result.green,
    selected: result.selected,
    reds: result.reds.map((red) => red.check),
  });
  let check = mergeCheck(config, root, changedFiles(root, base, 'HEAD'), base, env, null);
  const checks = [...state.mergeChecks, summary(records, check)];
  const sentBack = [...conflicts];
  if (!check.green) {
    const owned = records.map((record) => ({
      lane: record.lane,
      files: changedFiles(root, `${record.commit}^1`, record.commit),
    }));
    const hit = new Set(check.reds.flatMap((red) => culprits(red, owned)));
    for (const lane of hit)
      sentBack.push({ lane, why: `${check.reds.map((r) => r.check).join(', ')} red at merge`, revert: null });
    records = records.filter((record) => !hit.has(record.lane));
    state = revertPending(root, config, { ...state, sentBack: [...state.sentBack, ...sentBack] });
    check = mergeCheck(config, root, changedFiles(root, base, 'HEAD'), base, env, null);
    checks.push(summary(records, check));
  } else if (sentBack.length > 0) state = { ...state, sentBack: [...state.sentBack, ...sentBack] };
  // Folded after the check and any revert: a lane sent back takes its strings with it.
  foldFragments(root, config);
  const merged = [...state.merged.filter((m) => !records.some((r) => r.lane === m.lane)), ...records];
  writeState(root, { ...state, batch: null, merged, mergeChecks: checks });
  return { merged: records, sentBack, held, green: check.green, head: head(root) };
}

/** A crash drill: the batch stops here (marked), so a drill can kill the orchestrator mid-batch. */
function drillPause(root: string): void {
  const marker = path.join(root, '.lane', 'drill-paused');
  writeFileSync(marker, `${String(process.pid)}\n`);
  const until = Date.now() + 120_000;
  while (Date.now() < until && existsSync(marker)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
}
