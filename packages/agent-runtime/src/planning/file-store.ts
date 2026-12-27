/**
 * Plans as documents in the project (A2.24, § Planning mode: "Plans are documents. They are versioned in the
 * project"): one `<data folder>/plans/<plan id>.md` per plan, the plan in Markdown for a person and a decision log, with
 * every version's record kept in a comment block at its end, which is what the store reads back. A plan is therefore
 * resumable from any session and on any surface that sees the project's files.
 *
 * The agent never writes here itself: the gate refuses an edit under the plans folder (policy.ts), and a command that
 * changes a plan file under an approved plan is a deviation (scope-watch.ts).
 */
import { projectFolders } from '../project-folders.ts';
import type { ProjectFiles } from './project-files.ts';
import { planEnded } from './policy.ts';
import { planMarkdown } from './record.ts';
import type { PlanStore } from './store.ts';
import type { PlanRecord } from './types.ts';

const OPEN = '<!-- cuck-plan';
const CLOSE = '-->';
/** Versions kept per plan file (the newest last). */
export const MAX_KEPT_VERSIONS = 50;

export const planPath = (dataFolder: string, planId: string): string =>
  `${projectFolders(dataFolder).plansDir}/${planId.replace(/[^A-Za-z0-9._-]/g, '_')}.md`;

/** The file's text: the Markdown, then every kept version, JSON in a comment (`--` escaped so it cannot close it). */
export function planFileText(versions: readonly PlanRecord[]): string {
  const latest = versions.at(-1);
  if (latest === undefined) throw new Error('a plan file needs at least one version');
  const json = JSON.stringify({ format: 1, versions }).replaceAll('--', '-\\u002d');
  return `${planMarkdown(latest)}\n\n${OPEN}\n${json}\n${CLOSE}\n`;
}

const isRecord = (value: unknown): value is PlanRecord =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { id?: unknown }).id === 'string' &&
  typeof (value as { sessionId?: unknown }).sessionId === 'string' &&
  typeof (value as { status?: unknown }).status === 'string';

/** Every version a plan file keeps, oldest first; empty for a file that is not a plan (or was mangled). */
export function parsePlanFile(text: string): readonly PlanRecord[] {
  const start = text.lastIndexOf(OPEN);
  if (start < 0) return [];
  const end = text.indexOf(CLOSE, start + OPEN.length);
  if (end < 0) return [];
  try {
    const parsed: unknown = JSON.parse(text.slice(start + OPEN.length, end));
    const versions = (parsed as { versions?: unknown }).versions;
    return Array.isArray(versions) ? versions.filter(isRecord) : [];
  } catch {
    return [];
  }
}

/** A plan store over the project's files. Each call reads the files afresh (another surface may have changed them). */
export function filePlanStore(
  files: ProjectFiles,
  dataFolder: string,
  signal: AbortSignal = new AbortController().signal,
): PlanStore {
  const { plansDir } = projectFolders(dataFolder);
  async function all(): Promise<PlanRecord[][]> {
    const paths = await files.list(`${plansDir}/*.md`, signal);
    const out: PlanRecord[][] = [];
    for (const path of paths) {
      const text = await files.read(path, signal);
      const versions = text === null ? [] : parsePlanFile(text);
      if (versions.length > 0) out.push([...versions]);
    }
    return out;
  }
  const latestOf = (versions: readonly PlanRecord[]): PlanRecord | undefined => versions.at(-1);
  async function forSession(sessionId: string): Promise<PlanRecord[]> {
    return (await all())
      .map(latestOf)
      .filter((plan): plan is PlanRecord => plan?.sessionId === sessionId)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }
  return {
    async current(sessionId) {
      return [...(await forSession(sessionId))].reverse().find((plan) => !planEnded(plan.status)) ?? null;
    },
    async latest(sessionId) {
      return (await forSession(sessionId)).at(-1) ?? null;
    },
    async save(plan) {
      const path = planPath(dataFolder, plan.id);
      const text = await files.read(path, signal);
      const kept = text === null ? [] : parsePlanFile(text);
      // The same version saved again (a status change, progress) replaces its entry; a new version is appended.
      const at = kept.findIndex((entry) => entry.version === plan.version);
      const versions = at < 0 ? [...kept, plan] : kept.map((entry, index) => (index === at ? plan : entry));
      await files.write(path, planFileText(versions.slice(-MAX_KEPT_VERSIONS)), signal);
    },
    async history(sessionId) {
      return (await all())
        .filter((versions) => latestOf(versions)?.sessionId === sessionId)
        .flat()
        .sort((a, b) => a.updatedAt - b.updatedAt);
    },
  };
}
