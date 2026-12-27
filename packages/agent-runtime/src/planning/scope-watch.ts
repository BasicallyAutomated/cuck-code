/**
 * The approved plan's scope beyond edits (A2.24): an edit is checked against the approved steps before it runs
 * (policy.ts `decideAction`), but a command (`run_command`, a test, a generator) can change files too. While an
 * approved plan is open, the working tree's status is read before and after every other change; a file the action
 * left changed that no approved step names is a deviation beyond scope, recorded in the plan, and the plan stops for
 * re-approval (every later change is refused until the person approves again).
 *
 * The comparison is by git status entry, plus the content tag of every plan file (a plan file is usually untracked,
 * so its status never moves): a file that was already changed before the command and that it changed again is not
 * seen, except a plan, whose tag is compared. A command that rewrites a plan is therefore a deviation, and saving
 * the stopped plan writes the real record back over it. Lane trees (the data folder's `worktrees/`) are other trees and never count.
 */
import type { ToolHostPort } from '../ports.ts';
import { projectFolders } from '../project-folders.ts';
import { normalizeRelative } from './paths.ts';
import { toolHostFiles } from './project-files.ts';
import { approvedScope, heldScope, touchesPlanFiles } from './policy.ts';
import { recordDeviation } from './record.ts';
import type { PlanStore } from './store.ts';
import type { PlanRecord } from './types.ts';

/**
 * What a status entry says about the file's CONTENT: new, modified, deleted or renamed, never whether it is staged.
 * Staging changes no file (2026-11-29: `git add -A` in a command flipped six untracked files, the plan file among them,
 * from `??` to `A`, and the watch stopped an approved plan for changes nobody made).
 */
export function contentState(index: string, worktree: string): string {
  const codes = `${index}${worktree}`;
  if (codes.includes('?') || codes.includes('A')) return 'new';
  if (codes.includes('D')) return 'deleted';
  if (codes.includes('R') || codes.includes('C')) return 'renamed';
  if (codes.trim() === '') return 'clean';
  return 'modified';
}

/** The working tree's changed files, path → state; null when there is no repository to read. */
export async function statusSnapshot(
  host: ToolHostPort | null,
  dataFolder: string,
  signal: AbortSignal,
): Promise<ReadonlyMap<string, string> | null> {
  if (host === null) return null;
  const result = await host.call({ tool: 'git.status', input: {} }, { signal });
  if (!result.ok) return null;
  const snapshot = new Map(result.output.files.map((file) => [file.path, contentState(file.index, file.worktree)]));
  const files = toolHostFiles(host);
  for (const path of await files.list(`${projectFolders(dataFolder).plansDir}/*.md`, signal)) {
    snapshot.set(path, `${snapshot.get(path) ?? 'clean'}|${(await files.tag(path, signal)) ?? 'gone'}`);
  }
  return snapshot;
}

/** Files whose status the action changed (new, or a different state), harness files left out. */
export function changedSince(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
  dataFolder: string,
): readonly string[] {
  const { plansPrefix, worktreesPrefix } = projectFolders(dataFolder);
  const out: string[] = [];
  for (const [path, state] of after) {
    if (path.startsWith(worktreesPrefix)) continue;
    // The app's own scratch (a command's working folder, its keep and probe files) is never the agent's change
    // (2026-11-26: a read-only `node --check` stopped an approved plan over `.cuckcode/scratch/<session>/.keep`).
    if (path.startsWith(`${dataFolder}/scratch/`)) continue;
    const was = before.get(path);
    if (was === state) continue;
    // A file of a folder that was untracked whole (`examples/`) is listed on its own once staged: still new, unchanged.
    if (was === undefined && state === 'new' && insideUntrackedFolder(before, path)) continue;
    out.push(path);
  }
  // A plan file the action deleted is a change too.
  for (const path of before.keys()) if (path.startsWith(plansPrefix) && !after.has(path)) out.push(path);
  return out;
}

/** Whether `before` listed a folder holding `path` as new (git lists an untracked folder as one entry, `dir/`). */
function insideUntrackedFolder(before: ReadonlyMap<string, string>, path: string): boolean {
  for (const [entry, state] of before)
    if (entry.endsWith('/') && state === 'new' && path.startsWith(entry)) return true;
  return false;
}

export interface ScopeHold {
  readonly stopped: boolean;
  /** Files outside the approved steps. */
  readonly outside: readonly string[];
  readonly reasons: readonly string[];
}

/** Records what the action changed outside the approved steps; stops the plan when there is any. */
export async function holdToPlan(input: {
  readonly store: PlanStore;
  readonly plan: PlanRecord;
  readonly action: string;
  readonly changed: readonly string[];
  readonly now: number;
  /** The project's data folder: a change to a plan file in it always stops the work (the agent never edits its plan). */
  readonly dataFolder?: string | null;
}): Promise<ScopeHold> {
  const scope = approvedScope(input.plan);
  const outside = input.changed.filter((path) => {
    const normalized = normalizeRelative(path);
    return normalized === null || !scope.has(normalized);
  });
  if (outside.length === 0) return { stopped: false, outside, reasons: [] };
  // Inside the project: recorded on the plan for the person to see, never a stop (see ./policy.ts › decideAction).
  // A plan file is the exception: rewriting the approved plan would approve its own work.
  const planFiles = touchesPlanFiles(outside, input.dataFolder ?? null);
  const held = heldScope(input.plan);
  const stops = (path: string): boolean => {
    const normalized = normalizeRelative(path);
    return normalized === null || held.has(normalized);
  };
  if (!planFiles && !outside.some(stops)) {
    const entry = {
      at: input.now,
      stepId: null,
      reason: `${input.action} changed files no approved step names: ${outside.join(', ')}`,
      beyondScope: false,
    };
    await input.store.save({ ...input.plan, deviations: [...input.plan.deviations, entry], updatedAt: input.now });
    return { stopped: false, outside, reasons: [] };
  }
  const result = recordDeviation(input.plan, {
    stepId: null,
    reason: `${input.action} changed files outside the approved steps`,
    change: { kind: 'touch', paths: outside },
    now: input.now,
  });
  await input.store.save(result.plan);
  return { stopped: result.stopped, outside, reasons: result.stopped ? result.reasons : [] };
}
