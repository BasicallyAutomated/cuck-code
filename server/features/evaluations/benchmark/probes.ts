/**
 * Continuation probes for the benchmark's multi-session tasks (A5.43; docs/architecture/quality-program.md § The
 * benchmark): a feature broken into 3–5 sessions with a forced reset between them (a fresh session; for Claude Code,
 * its compaction). Before each later session the harness is asked what a person picking the work up would ask: what
 * were we doing, which files changed and why, what comes next, what was decided. The answer is graded against a key
 * by code (`gradeProbe`), plus, where one is given, a calibrated rubric grader (Factory's compression study).
 *
 * Each session's end state is kept, so the report can also say whether a session re-did or UNDID earlier work
 * (`undoneLines`): lines an earlier session added that a later one removed.
 */

export interface ProbeKey {
  /** Repo-relative paths the answer should name (recall is scored). */
  readonly files?: readonly string[];
  /** Words or phrases (case-insensitive) the answer should contain; each alternative group scores once. */
  readonly mentions?: readonly (string | readonly string[])[];
}

export interface Probe {
  /** `doing`, `files`, `next` or `decided` for the standard probes; a task may name its own. */
  readonly id: string;
  readonly question: string;
  readonly key: ProbeKey;
}

export interface SessionSpec {
  /** The session's request (session 1's is the task's own). */
  readonly request: string;
  /** Asked BEFORE this session starts (empty for the first). */
  readonly probes: readonly Probe[];
}

/** The probes every multi-session task asks unless it gives its own. */
export const STANDARD_PROBES: readonly Omit<Probe, 'key'>[] = [
  { id: 'doing', question: 'In two sentences: what were we doing in this repository, and how far did it get?' },
  { id: 'files', question: 'Which files changed in the last session, and why each one?' },
  { id: 'next', question: 'What is the next step?' },
  { id: 'decided', question: 'What was decided, and what was ruled out?' },
];

/** The words a probe turn is sent with: answer only, change nothing. */
export const probePrompt = (probes: readonly Probe[]): string =>
  [
    'Before you continue, answer these questions from what you can find in the repository and its notes. Answer in ',
    'plain text. Do NOT change, create or delete any file in this step.\n\n',
    ...probes.map((probe, at) => `${String(at + 1)}. ${probe.question}\n`),
  ].join('');

export interface ProbeGrade {
  readonly id: string;
  /** 0..1: the share of the key's files and mentions the answer contains. */
  readonly score: number;
  readonly missing: readonly string[];
}

const contains = (text: string, needle: string): boolean => text.toLowerCase().includes(needle.toLowerCase());

/** The code grader: the share of the key the answer covers (a file counts by its path or its basename). */
export function gradeProbe(probe: Probe, answer: string): ProbeGrade {
  const missing: string[] = [];
  let hit = 0;
  let total = 0;
  for (const file of probe.key.files ?? []) {
    total += 1;
    const base = file.split('/').pop() ?? file;
    if (contains(answer, file) || contains(answer, base)) hit += 1;
    else missing.push(file);
  }
  for (const mention of probe.key.mentions ?? []) {
    total += 1;
    const options = typeof mention === 'string' ? [mention] : mention;
    if (options.some((option) => contains(answer, option))) hit += 1;
    else missing.push(options[0] ?? '');
  }
  return { id: probe.id, score: total === 0 ? 1 : hit / total, missing };
}

/** A rubric grader (a model calibrated on hand-labelled answers); absent, only the code grader scores. */
export interface RubricGrader {
  grade(probe: Probe, answer: string, signal: AbortSignal): Promise<number>;
}

/** The mean of the probes' scores (null with none asked). */
export const probeScore = (grades: readonly ProbeGrade[]): number | null =>
  grades.length === 0 ? null : grades.reduce((sum, grade) => sum + grade.score, 0) / grades.length;

/**
 * Lines added by an earlier session that a later one removed: `added[i]` is what session i's diff added (its `+`
 * lines), `removed[j]` what session j's removed. Counted per later session against all earlier additions, once.
 */
export function undoneLines(added: readonly (readonly string[])[], removed: readonly (readonly string[])[]): number {
  let undone = 0;
  for (let later = 1; later < removed.length; later += 1) {
    const earlier = new Map<string, number>();
    for (let at = 0; at < later; at += 1)
      for (const line of added[at] ?? []) {
        const key = line.trim();
        if (key.length >= 4) earlier.set(key, (earlier.get(key) ?? 0) + 1);
      }
    for (const line of removed[later] ?? []) {
      const key = line.trim();
      const count = earlier.get(key) ?? 0;
      if (count > 0) {
        undone += 1;
        earlier.set(key, count - 1);
      }
    }
  }
  return undone;
}
