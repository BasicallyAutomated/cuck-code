/**
 * The `diff-size` quality check (lane HYGIENE, A5.49; switch `diffCap`): a turn whose change is over the diff cap (400
 * changed lines) is asked to split into stacked steps, each with its own proof. Review finds defects well up to
 * 200–400 changed lines and far fewer past that (the program's § 1, rank 15), and a split step can be proven and
 * reviewed on its own.
 *
 * What counts (./diff-lines.ts): added plus removed lines of the TURN's change, measured from the snapshot taken at
 * its start, whatever wrote them (an edit tool or a shell command). Commits the agent made during the turn count too:
 * committing is no way out of the cap. Work the person left uncommitted before the turn does not count. Generated
 * files and lockfiles (./diff-lines.ts › isGeneratedFile) and binary files never count. With no start snapshot (a
 * host whose checkpoints are not git commits) the measure falls back to the edited files against HEAD, and says so.
 *
 * The finding names the files by size and a split by area (the package, the feature or the top folder), and how to
 * park the later steps without losing them. A change that could not be read whole is never `passed`: with what was
 * read already over the cap it fails; under it, the size is unknown and the check is `skipped` with why, so a turn is
 * never sent back to split a change nobody measured (2026-11-29: "too large to read whole (0 changed lines read)" on a
 * project full of untracked files). No tool host, or no repository: `skipped`.
 */
import { readTurnDiff, type ChangedFile, type TurnDiff } from './diff-lines.ts';
import type { QualityCheck, QualityCheckAnswer } from './quality-check.ts';

/** The cap: changed lines (added plus removed) a turn may leave uncommitted. */
export const DIFF_CAP_LINES = 400;

/** How many files and areas the finding lists. */
const MAX_LISTED = 8;

/** The area a file belongs to, for the suggested split: `packages/<p>`, `<x>/features/<f>`, else its top folder. */
export function areaOf(path: string): string {
  const parts = path.split('/');
  const features = parts.indexOf('features');
  if (features >= 0 && features + 1 < parts.length - 1) return parts.slice(0, features + 2).join('/');
  if ((parts[0] === 'packages' || parts[0] === 'apps' || parts[0] === 'crates') && parts.length > 2)
    return parts.slice(0, 2).join('/');
  return parts.length > 1 ? (parts[0] ?? path) : '(root)';
}

const counted = (file: ChangedFile): number => (file.generated || file.binary ? 0 : file.added.length + file.removed);

export interface DiffSizeVerdict {
  readonly changed: number;
  readonly cap: number;
  readonly over: boolean;
  /** The files that count, largest first. */
  readonly files: readonly { readonly path: string; readonly lines: number }[];
  /** The suggested steps: one per area, largest first. */
  readonly areas: readonly { readonly area: string; readonly lines: number; readonly files: number }[];
}

/** Pure: how big the change is, and where it could be cut. */
export function diffSizeVerdict(files: readonly ChangedFile[], cap: number = DIFF_CAP_LINES): DiffSizeVerdict {
  const sized = files
    .map((file) => ({ path: file.path, lines: counted(file) }))
    .filter((file) => file.lines > 0)
    .sort((a, b) => b.lines - a.lines || a.path.localeCompare(b.path));
  const changed = sized.reduce((sum, file) => sum + file.lines, 0);
  const byArea = new Map<string, { lines: number; files: number }>();
  for (const file of sized) {
    const area = areaOf(file.path);
    const entry = byArea.get(area) ?? { lines: 0, files: 0 };
    byArea.set(area, { lines: entry.lines + file.lines, files: entry.files + 1 });
  }
  const areas = [...byArea.entries()]
    .map(([area, entry]) => ({ area, ...entry }))
    .sort((a, b) => b.lines - a.lines || a.area.localeCompare(b.area));
  return { changed, cap, over: changed > cap, files: sized, areas };
}

const plural = (count: number, word: string): string => `${String(count)} ${word}${count === 1 ? '' : 's'}`;

/** How the agent is told to keep the later steps without losing them, by what the change was measured from. */
function parkAdvice(diff: Pick<TurnDiff, 'baseline' | 'baseRef'>): string {
  if (diff.baseline === 'turn-start' && diff.baseRef !== null) {
    return `Split it into stacked steps: finish ONE step in this turn with its proof (its tests passing). Park the rest as a patch in your scratch folder (\`git diff ${diff.baseRef} -- <files> > <scratch>/next-step.patch\`), put those files back as they were when the turn started (\`git checkout ${diff.baseRef} -- <files>\`; delete files that are new), and name the patch as the next step in your last message. The whole turn counts, commits included, so committing does not shrink it.`;
  }
  return "Split it into stacked steps: finish ONE step in this turn with its proof (its tests passing). Park the rest as a patch in your scratch folder (`git diff -- <files> > <scratch>/next-step.patch`) and name it as the next step in your last message. This was measured against the last commit (no snapshot of the turn's start), so it may include work that was uncommitted before this turn: never revert or commit work that is not yours.";
}

/** The answer the check gives for a verdict (the stop gate sends the findings back as one message). */
export function diffSizeAnswer(
  verdict: DiffSizeVerdict,
  diff: Pick<TurnDiff, 'complete' | 'baseline' | 'baseRef'>,
): QualityCheckAnswer {
  const measured = diff.baseline === 'head' ? ' (against the last commit)' : '';
  if (!verdict.over && !diff.complete) {
    return {
      outcome: 'skipped',
      detail: `could not read the whole change (${String(verdict.changed)} changed lines read, under the cap of ${String(verdict.cap)})${measured}`,
      findings: [],
    };
  }
  if (!verdict.over && diff.complete) {
    return {
      outcome: 'passed',
      detail: `${String(verdict.changed)} of ${String(verdict.cap)} changed lines${measured}`,
      findings: [],
    };
  }
  const files = verdict.files.slice(0, MAX_LISTED).map((file) => `${file.path} (${String(file.lines)})`);
  const more = verdict.files.length - MAX_LISTED;
  const steps = verdict.areas
    .slice(0, MAX_LISTED)
    .map(
      (area, at) =>
        `step ${String(at + 1)}: ${area.area} (${String(area.lines)} lines in ${plural(area.files, 'file')})`,
    );
  const size = diff.complete
    ? `${String(verdict.changed)} changed lines`
    : `too large to read whole (${String(verdict.changed)} changed lines read)`;
  return {
    outcome: 'failed',
    detail: `${size}, over the cap of ${String(verdict.cap)}${measured}`,
    findings: [
      `The change is ${size} (the cap is ${String(verdict.cap)}). ${parkAdvice(diff)}`,
      ...(files.length === 0
        ? []
        : [`Largest files: ${files.join(', ')}${more > 0 ? `, and ${String(more)} more` : ''}.`]),
      verdict.areas.length > 1
        ? `A split by area: ${steps.join('; ')}.`
        : `It is all in ${verdict.areas[0]?.area ?? 'one area'}: split it by behaviour (a helper and its tests first, then each caller).`,
    ],
  };
}

export const diffSizeCheck: QualityCheck = {
  kind: 'diff-size',
  async run({ task, ports, signal, turn }) {
    const diff = await readTurnDiff(
      ports,
      { sessionId: task.sessionId, turnId: task.id, input: turn?.input ?? null, changedPaths: task.changedPaths },
      signal,
    );
    if (diff === null) return { outcome: 'skipped', detail: 'no repository to read the change from', findings: [] };
    return diffSizeAnswer(diffSizeVerdict(diff.files), diff);
  },
};
