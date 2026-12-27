/**
 * The live progress board (A2b.18; DESIGN § How this plan is tracked, § Planning mode, in depth, § Harness ideas 8):
 * one page per plan, a project's ledger-style plan file (`LEDGER.md`, or `plans/<name>.ledger.md` in the project data folder).
 *
 * Counted, never estimated: every number is a count of lines in the file (done and left, per wave and per phase).
 * Beside it, per lane its current step and last activity (quiet ones flagged), per blocked line what it waits on
 * (a person's decision, a machine, another lane or a gate) and the open questions, each with its recommendation and
 * the lines it unblocks. Answering a question here records the answer in the inbox's batch AND writes it into the
 * plan, which moves the line it blocked.
 *
 * Text from the plan file and from lanes is data shown to the person, never run as an instruction.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** What a blocked line waits on. `question` is a person's answer to a batched question; `person` a decision. */
export type ProgressBlockKind = 'person' | 'question' | 'machine' | 'lane' | 'gate' | 'other';

export interface ProgressCounts {
  readonly done: number;
  /** Lines not done (blocked ones included). */
  readonly left: number;
  /** Of `left`: the lines that wait on something unresolved. */
  readonly blocked: number;
  readonly total: number;
}

/** A wave's or a phase's count. */
export interface ProgressGroup {
  /** `W3`, `A2b`; `none` for the lines that name no wave. */
  readonly key: string;
  readonly label: string;
  readonly counts: ProgressCounts;
}

export interface ProgressPlanRef {
  /** Root-relative path of the plan file. */
  readonly path: string;
  readonly title: string;
}

export interface ProgressBlocker {
  readonly kind: ProgressBlockKind;
  /** The plan's own words after "blocked on". */
  readonly text: string;
  /** The question, ledger line or lane it names, when it names one. */
  readonly ref: string | null;
  /** What the machine, lane, queue or gate it names is doing now (a state word), or null when it is not known. */
  readonly state: string | null;
  /** The thing it waited on has settled (an answered question, a done line): shown struck, never counted. */
  readonly resolved: boolean;
}

export interface ProgressLine {
  readonly id: string;
  readonly title: string;
  readonly wave: string | null;
  readonly phase: string;
  readonly blockers: readonly ProgressBlocker[];
}

export interface ProgressLane {
  readonly laneId: Id;
  readonly title: string;
  readonly branch: string;
  readonly status: string;
  /** The ledger lines its title names. */
  readonly lines: readonly string[];
  readonly sessionIds: readonly Id[];
  /** What its agent is doing now (a tool and what it works on), or null when nothing was seen. */
  readonly currentStep: string | null;
  readonly lastActivityAt: IsoTimestamp | null;
  /** Active, and nothing seen for longer than the quiet limit. */
  readonly quiet: boolean;
}

export interface ProgressQuestionOption {
  readonly id: string;
  readonly label: string;
  readonly recommended: boolean;
}

export interface ProgressQuestion {
  readonly batchId: Id;
  readonly questionId: string;
  readonly sessionId: Id;
  readonly question: string;
  readonly assumption: string;
  readonly options: readonly ProgressQuestionOption[];
  /** The option the agent recommends (its assumption), or null. */
  readonly recommended: string | null;
  readonly blocking: boolean;
  /** The ledger lines answering it moves. */
  readonly unblocks: readonly { readonly id: string; readonly title: string }[];
}

export interface ProgressBoard {
  readonly plan: ProgressPlanRef;
  readonly totals: ProgressCounts;
  readonly waves: readonly ProgressGroup[];
  readonly phases: readonly ProgressGroup[];
  readonly lanes: readonly ProgressLane[];
  /** False when the project's lanes could not be read (no git here): then `lanes` is unknown, not empty. */
  readonly lanesAvailable: boolean;
  /** Lines with something unresolved they wait on. */
  readonly blocked: readonly ProgressLine[];
  readonly questions: readonly ProgressQuestion[];
  /** The project's queued and running runs, or null when the queue is not readable. */
  readonly queue: { readonly queued: number; readonly running: number } | null;
  /** How long a lane may be silent before it is flagged. */
  readonly quietAfterMinutes: number;
  readonly generatedAt: IsoTimestamp;
}

export interface ProgressView {
  readonly plans: readonly ProgressPlanRef[];
  /** The chosen plan's board, or null when the project has no ledger-style plan file. */
  readonly board: ProgressBoard | null;
}

export interface ProgressQuery {
  /** The plan file; the first one when absent. */
  readonly plan?: string;
}

export interface AnswerProgressQuestionRequest {
  readonly plan: string;
  readonly batchId: Id;
  readonly questionId: string;
  readonly optionIds: readonly string[];
  readonly text: string | null;
}

// @gen:types

export const progressApi = defineApi({
  endpoints: {
    getCodeProgress: endpoint
      .get('/v1/code/projects/:projectId/progress')
      .query<ProgressQuery>()
      .returns<ProgressView>(),
    answerCodeProgressQuestion: endpoint
      .post('/v1/code/projects/:projectId/progress/answers')
      .body<AnswerProgressQuestionRequest>()
      .returns<ProgressView>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    /** The progress board of one of the project's plan files: counts, lanes, blocked lines and open questions. */
    getCodeProgress: (projectId: Id, query: ProgressQuery, options?: RequestOptions) =>
      request('getCodeProgress', { path: { projectId }, query }, options),
    /** Answers a batched question and writes the answer into the plan, moving the line it blocked. */
    answerCodeProgressQuestion: (projectId: Id, body: AnswerProgressQuestionRequest, options?: RequestOptions) =>
      request('answerCodeProgressQuestion', { path: { projectId }, body }, options),
    // @gen:client
  }),
});
