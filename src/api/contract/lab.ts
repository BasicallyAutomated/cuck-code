import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { StatWidget, TimeSeriesWidget } from './widgets.ts';

/**
 * The Lab (GET /v1/lab): a workbench for looking into how the assistant behaves. One snapshot feeds the page's
 * headline stats and its three views: Investigate (traces), Manage (experiments) and Test (suites). Text fields are
 * data, rendered as-is.
 */
export interface LabSnapshot {
  readonly updatedAt: IsoTimestamp;
  /** Headline figures above the views (same shape as dashboard stats). */
  readonly stats: readonly StatWidget[];
  readonly investigate: {
    /** Response latency over time (e.g. p50 and p95 series). */
    readonly latency: TimeSeriesWidget;
    /** Recent traces, newest first. */
    readonly traces: readonly LabTrace[];
  };
  readonly experiments: readonly LabExperiment[];
  readonly suites: readonly LabSuite[];
}

export type LabTraceStatus = 'ok' | 'slow' | 'error';

/** One recorded request: what was asked, which model answered, and how it went. */
export interface LabTrace {
  readonly id: Id;
  /** Short summary of the request. */
  readonly title: string;
  readonly model: string;
  readonly status: LabTraceStatus;
  readonly latencyMs: number;
  readonly tokens: number;
  readonly startedAt: IsoTimestamp;
}

export type LabExperimentStatus = 'draft' | 'running' | 'paused' | 'complete';

export interface LabExperiment {
  readonly id: Id;
  readonly name: string;
  readonly description: string;
  readonly status: LabExperimentStatus;
  /** Serving traffic. Toggled with PATCH /v1/lab/experiments/:experimentId. */
  readonly enabled: boolean;
  /** Share of traffic, 0–1. */
  readonly rollout: number;
  readonly owner: string;
  readonly updatedAt: IsoTimestamp;
}

/** PATCH body for an experiment. */
export interface LabExperimentPatch {
  readonly enabled: boolean;
}

export type LabCaseStatus = 'passed' | 'failed' | 'skipped';

export interface LabCaseResult {
  readonly id: Id;
  readonly name: string;
  readonly status: LabCaseStatus;
  readonly durationMs: number;
  /** Why it failed or was skipped. */
  readonly message?: string;
}

/** One run of a suite: when it finished and each case's outcome. */
export interface LabRun {
  readonly id: Id;
  readonly suiteId: Id;
  readonly finishedAt: IsoTimestamp;
  readonly durationMs: number;
  readonly cases: readonly LabCaseResult[];
}

export interface LabSuite {
  readonly id: Id;
  readonly name: string;
  readonly description: string;
  readonly caseCount: number;
  /** Null until the suite has run. Started with POST /v1/lab/suites/:suiteId/runs, which answers the new LabRun. */
  readonly lastRun: LabRun | null;
}

// @gen:types

export const labApi = defineApi({
  endpoints: {
    getLab: endpoint.get('/v1/lab').returns<LabSnapshot>(),
    updateLabExperiment: endpoint
      .patch('/v1/lab/experiments/:experimentId')
      .body<LabExperimentPatch>()
      .returns<LabExperiment>(),
    runLabSuite: endpoint.post('/v1/lab/suites/:suiteId/runs').returns<LabRun>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getLab: (options?: RequestOptions) => request('getLab', {}, options),
    /** Switches an experiment on or off; answers the updated experiment. */
    updateLabExperiment: (experimentId: Id, patch: LabExperimentPatch, options?: RequestOptions) =>
      request('updateLabExperiment', { path: { experimentId }, body: patch }, options),
    /** Runs a suite to completion; answers the run (also the suite's new `lastRun`). */
    runLabSuite: (suiteId: Id, options?: RequestOptions) => request('runLabSuite', { path: { suiteId } }, options),
    // @gen:client
  }),
});
