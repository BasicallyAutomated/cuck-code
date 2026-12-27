/**
 * The supervisor's split of one feature's work into parts (A4g.9; DESIGN § The supervisor, § Worktrees, git and agents
 * working side by side): every agent that changes code for the feature is one part, with the files its task names.
 * A host hands the parts to its co-editing sharing policy (`shareSplitWork`), which puts the 2–3 parts of one feature
 * that touch the same file on one shared live copy instead of separate lanes that would collide at merge.
 *
 * Pure. Only roles that change code are parts (a coder; a designer's mock-ups too): an explorer, a verifier, a
 * researcher or a reviewer reads and shares nothing. A part's files are the project paths its task names (`src/a.ts`,
 * `./server/b.ts`), its lane's claims when it has a lane being the host's to add; a part that names none is kept (its
 * files may become known later) and shares nothing yet.
 */
import type { SubagentRole } from '../types.ts';

/** The roles whose work changes files. */
export const EDITING_ROLES: ReadonlySet<SubagentRole> = new Set<SubagentRole>(['coder', 'designer']);

/** One agent's share of the feature's work, as the host knows it when the agent starts. */
export interface WorkPart {
  readonly agentId: string;
  readonly role: SubagentRole;
  /** What the agent was asked to do (the parent's words). */
  readonly task: string;
}

/** A part as the sharing policy reads it (server/features/co-editing/sharing-policy.ts › `PlanPart`). */
export interface SplitPart {
  readonly agentId: string;
  readonly featureId: string;
  readonly files: readonly string[];
}

/** A path with a folder or a file extension, never a URL, an absolute path or one leaving the project. */
const PATH = /(?:^|[\s`'"([])((?:\.\/)?[A-Za-z0-9_@.-]+(?:\/[A-Za-z0-9_@.-]+)*\.[A-Za-z0-9]{1,8})(?=$|[\s`'"),.:;\]])/g;

/** The project paths a task names, in the order it names them, each once. */
export function filesNamedIn(task: string): readonly string[] {
  const found: string[] = [];
  for (const match of task.matchAll(PATH)) {
    const raw = match[1];
    if (raw === undefined) continue;
    const path = raw.replace(/^\.\//, '');
    if (path.split('/').some((segment) => segment === '..' || segment === '')) continue;
    if (/^v?[0-9][0-9.]*$/.test(path)) continue; // a version or a number, not a file
    if (!found.includes(path)) found.push(path);
  }
  return found;
}

/** The feature's work split into parts: one per agent that changes code, in the order they started. */
export function splitFeatureWork(featureId: string, parts: readonly WorkPart[]): readonly SplitPart[] {
  const split: SplitPart[] = [];
  for (const part of parts) {
    if (!EDITING_ROLES.has(part.role) || split.some((known) => known.agentId === part.agentId)) continue;
    split.push({ agentId: part.agentId, featureId, files: filesNamedIn(part.task) });
  }
  return split;
}
