/**
 * The progress board (A2b.18), computed from facts and nothing else: the plan file's text, the project's lanes with
 * what their agents last did, the open batched questions, the fleet and the queue. Pure, with the clock passed in, so
 * every number can be recounted from the same inputs and a rule a mutant breaks is one named entry of
 * `PROGRESS_RULES`.
 *
 *  - COUNTS are counts of the file's lines (done / left / blocked), per wave and per phase. No estimate.
 *  - A line is BLOCKED when it is open and something it waits on is unresolved; waiting on a question answered in the
 *    file, or on a line the file now shows done, is resolved.
 *  - A lane is QUIET when it is active and nothing was seen from it (its record or its agents) for the quiet limit.
 *  - A question UNBLOCKS the open lines that name it as a blocker, and those that wait on a person while the question
 *    names them.
 */
import type {
  ProgressBlocker,
  ProgressBoard,
  ProgressCounts,
  ProgressGroup,
  ProgressLane,
  ProgressLine,
  ProgressPlanRef,
  ProgressQuestion,
} from '../../../src/api/contract/index.ts';
import { answeredIn, blockersOf } from './blockers.ts';
import { idsIn, type Ledger, type LedgerLine } from './ledger.ts';

export const QUIET_AFTER_MS = 20 * 60_000;

export interface LaneFact {
  readonly id: string;
  readonly title: string;
  readonly branch: string;
  readonly status: string;
  readonly sessionIds: readonly string[];
  readonly updatedAt: number;
  /** The newest thing its sessions did, or nulls when nothing was seen. */
  readonly lastEventAt: number | null;
  readonly step: string | null;
}

export interface QuestionFact {
  readonly batchId: string;
  readonly questionId: string;
  readonly sessionId: string;
  readonly question: string;
  readonly assumption: string;
  readonly options: readonly { readonly id: string; readonly label: string; readonly recommended: boolean }[];
  readonly blocking: boolean;
}

export interface BoardFacts {
  readonly plan: ProgressPlanRef;
  readonly ledger: Ledger;
  /** Null when the lanes could not be read: shown as unknown, never as none. */
  readonly lanes: readonly LaneFact[] | null;
  readonly questions: readonly QuestionFact[];
  readonly machines: readonly { readonly name: string; readonly online: boolean }[];
  readonly queue: { readonly queued: number; readonly running: number } | null;
  readonly now: number;
  readonly quietAfterMs?: number;
}

/** The rules a mutant can break (the board's proof). */
export interface ProgressRules {
  /** Whether a lane that last showed life at `lastSeen` is quiet at `now`. */
  readonly quiet: (lane: Pick<LaneFact, 'status'>, lastSeen: number | null, now: number, limit: number) => boolean;
  /** Whether an open line counts as blocked given its blockers. */
  readonly blocked: (line: LedgerLine, blockers: readonly ProgressBlocker[]) => boolean;
  /** The lines an answer to `question` moves. */
  readonly unblocks: (question: QuestionFact, lines: readonly BoardLine[]) => readonly BoardLine[];
}

export interface BoardLine extends ProgressLine {
  readonly done: boolean;
  readonly source: LedgerLine;
}

export const PROGRESS_RULES: ProgressRules = {
  quiet: (lane, lastSeen, now, limit) => lane.status === 'active' && (lastSeen === null || now - lastSeen > limit),
  blocked: (line, blockers) => !line.done && blockers.some((blocker) => !blocker.resolved),
  unblocks: (question, lines) => {
    const text = `${question.question} ${question.assumption}`;
    const named = new Set(idsIn(text, new Set(lines.map((line) => line.id))));
    return lines.filter(
      (line) =>
        !line.done &&
        line.blockers.some(
          (blocker) =>
            !blocker.resolved &&
            (blocker.ref === question.questionId || (blocker.kind === 'person' && named.has(line.id))),
        ),
    );
  },
};

const iso = (ms: number): string => new Date(ms).toISOString();

function countsOf(lines: readonly BoardLine[], rules: ProgressRules): ProgressCounts {
  const done = lines.filter((line) => line.done).length;
  const blocked = lines.filter((line) => rules.blocked(line.source, line.blockers)).length;
  return { done, left: lines.length - done, blocked, total: lines.length };
}

function groups(
  lines: readonly BoardLine[],
  keyOf: (line: BoardLine) => string,
  labelOf: (key: string) => string,
  rules: ProgressRules,
  order: (a: string, b: string) => number,
): ProgressGroup[] {
  const byKey = new Map<string, BoardLine[]>();
  for (const line of lines) {
    const key = keyOf(line);
    byKey.set(key, [...(byKey.get(key) ?? []), line]);
  }
  return [...byKey.keys()]
    .sort(order)
    .map((key) => ({ key, label: labelOf(key), counts: countsOf(byKey.get(key) ?? [], rules) }));
}

/** The lines as the board reads them: each blocker resolved against the answers and the file's own done lines. */
export function boardLines(facts: BoardFacts): readonly BoardLine[] {
  const known = new Set(facts.ledger.lines.map((line) => line.id));
  const done = new Map(facts.ledger.lines.map((line) => [line.id, line.done] as const));
  const lanesByName = new Map(
    (facts.lanes ?? []).map((lane) => [lane.branch.split('/').pop()?.toLowerCase() ?? '', lane]),
  );
  const lines = facts.ledger.lines.map((line): BoardLine => {
    const answered = answeredIn(line);
    const blockers = blockersOf(line, known).map((raw): ProgressBlocker => {
      if (raw.kind === 'question') {
        const waiting = raw.ref !== null && facts.questions.some((question) => question.questionId === raw.ref);
        const resolved = raw.ref !== null && answered.has(raw.ref);
        return { ...raw, state: resolved ? 'answered' : waiting ? 'open' : null, resolved };
      }
      if (raw.kind === 'lane' && raw.ref !== null) {
        if (done.has(raw.ref)) {
          const finished = done.get(raw.ref) === true;
          return { ...raw, state: finished ? 'done' : 'open', resolved: finished };
        }
        const lane = lanesByName.get(raw.ref.toLowerCase());
        return { ...raw, state: lane?.status ?? null, resolved: lane?.status === 'merged' };
      }
      if (raw.kind === 'machine') {
        const machine = facts.machines.find((candidate) =>
          raw.text.toLowerCase().includes(candidate.name.toLowerCase()),
        );
        return { ...raw, state: machine === undefined ? null : machine.online ? 'online' : 'offline', resolved: false };
      }
      if (raw.kind === 'gate' && facts.queue !== null) {
        const state = facts.queue.running > 0 ? 'running' : facts.queue.queued > 0 ? 'queued' : 'idle';
        return { ...raw, state, resolved: false };
      }
      return { ...raw, state: null, resolved: false };
    });
    return {
      id: line.id,
      title: line.title,
      wave: line.wave,
      phase: line.phase,
      blockers,
      done: line.done,
      source: line,
    };
  });
  return lines;
}

const waveOrder = (a: string, b: string): number => {
  if (a === 'none') return 1;
  if (b === 'none') return -1;
  return Number(a.slice(1)) - Number(b.slice(1));
};

export function buildBoard(facts: BoardFacts, rules: ProgressRules = PROGRESS_RULES): ProgressBoard {
  const limit = facts.quietAfterMs ?? QUIET_AFTER_MS;
  const lines = boardLines(facts);
  const known = new Set(lines.map((line) => line.id));
  const phaseOrder = [...new Set(lines.map((line) => line.phase))];
  const lanes = (facts.lanes ?? []).map((lane): ProgressLane => {
    const seen = [lane.updatedAt, lane.lastEventAt].filter((value): value is number => value !== null);
    const last = seen.length === 0 ? null : Math.max(...seen);
    return {
      laneId: lane.id,
      title: lane.title,
      branch: lane.branch,
      status: lane.status,
      lines: idsIn(lane.title, known),
      sessionIds: lane.sessionIds,
      currentStep: lane.step,
      lastActivityAt: last === null ? null : iso(last),
      quiet: rules.quiet(lane, last, facts.now, limit),
    };
  });
  const questions = facts.questions.map((question): ProgressQuestion => ({
    ...question,
    recommended: question.options.find((option) => option.recommended)?.label ?? null,
    unblocks: rules.unblocks(question, lines).map((line) => ({ id: line.id, title: line.title })),
  }));
  return {
    plan: facts.plan,
    totals: countsOf(lines, rules),
    waves: groups(
      lines,
      (line) => line.wave ?? 'none',
      (key) => (key === 'none' ? 'none' : key),
      rules,
      waveOrder,
    ),
    phases: groups(
      lines,
      (line) => line.phase,
      (key) => key,
      rules,
      (a, b) => phaseOrder.indexOf(a) - phaseOrder.indexOf(b),
    ),
    lanes,
    lanesAvailable: facts.lanes !== null,
    blocked: lines
      .filter((line) => rules.blocked(line.source, line.blockers))
      .map(({ id, title, wave, phase, blockers }) => ({
        id,
        title,
        wave,
        phase,
        blockers: blockers.filter((blocker) => !blocker.resolved),
      })),
    questions,
    queue: facts.queue,
    quietAfterMinutes: Math.round(limit / 60_000),
    generatedAt: iso(facts.now),
  };
}
