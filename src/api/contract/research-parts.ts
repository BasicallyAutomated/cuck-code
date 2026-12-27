/**
 * Research-shaped runs (no Research tab): a long run that plans, reads sources and answers with citations. Its plan is
 * an `approval_request` with a `plan` preview (the PlanApprovalCard); its progress is this part (the
 * SourcesProgressCard); its answer cites with `citation` parts, which carry into Documents as footnotes. How to map a
 * harness's events onto these: docs/recipes/plug-in-your-research-harness.md.
 */
import type { Id } from './common.ts';

/** One source a research run read (or is reading). */
export interface ResearchSource {
  readonly id: Id;
  readonly title: string;
  readonly url: string;
  readonly status: 'queued' | 'reading' | 'read' | 'skipped';
}

/**
 * A long, research-shaped run's progress (a deep-research harness, docs/recipes/plug-in-your-research-harness.md):
 * the step it is on, the sources read so far, and whether it still runs. Re-sent whole as it moves; the answer's
 * `citation` parts follow when it is done. Shown while `chat.researchRuns` is on.
 */
export interface ResearchProgressPart {
  readonly type: 'research_progress';
  readonly id: Id;
  /** The background run (cancel stops the reply's stream). */
  readonly runId: Id;
  /** What it researches (data). */
  readonly title: string;
  /** The step it is on, in words (data: "Comparing pricing pages"). */
  readonly step: string;
  readonly status: 'running' | 'done' | 'cancelled' | 'failed';
  readonly sources: readonly ResearchSource[];
  /** How many sources it plans to read, when it knows. */
  readonly sourcesPlanned: number | null;
}
