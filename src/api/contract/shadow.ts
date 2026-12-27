/**
 * Shadow mode for automations over the API (A5.11; DESIGN.md › Harness ideas › Working unattended 9): a new
 * automation starts in SHADOW. For each event it decides what it would do and records it, and makes nothing (its
 * session, if it has a prompt, runs in plan mode). People record what they actually did about the same event; the
 * report compares the two. Only a person promotes it to live. The server is server/features/shadow.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export const CODE_AUTOMATION_MODES = ['shadow', 'live'] as const;
export type CodeAutomationMode = (typeof CODE_AUTOMATION_MODES)[number];

/** One thing an automation does (or would do): its output's kind and what it is aimed at. */
export interface CodeShadowEffect {
  readonly kind: string;
  readonly target: string;
}

export const CODE_SHADOW_VERDICTS = ['same', 'differs', 'would-only', 'actual-only'] as const;
export type CodeShadowVerdict = (typeof CODE_SHADOW_VERDICTS)[number];

export interface CodeShadowRow {
  readonly eventKey: string;
  readonly wouldHave: readonly CodeShadowEffect[];
  /** What people did; null until someone records it. */
  readonly actual: readonly CodeShadowEffect[] | null;
  readonly verdict: CodeShadowVerdict;
}

export interface CodeShadowReport {
  readonly triggerId: Id;
  readonly name: string;
  readonly mode: CodeAutomationMode;
  readonly promotedAt: IsoTimestamp | null;
  readonly rows: readonly CodeShadowRow[];
  readonly counts: Readonly<Record<CodeShadowVerdict, number>>;
  /** Share of events where it would have done exactly what people did; null with nothing to compare. */
  readonly agreement: number | null;
}

export interface CodeShadowReports {
  readonly automations: readonly CodeShadowReport[];
}

export interface RecordCodeShadowActualRequest {
  readonly eventKey: string;
  readonly effects: readonly CodeShadowEffect[];
}

export const shadowApi = defineApi({
  endpoints: {
    getCodeShadowReports: endpoint.get('/v1/code/projects/:projectId/shadow').returns<CodeShadowReports>(),
    recordCodeShadowActual: endpoint
      .post('/v1/code/automations/:triggerId/shadow/actual')
      .body<RecordCodeShadowActualRequest>()
      .returns<CodeShadowReport>(),
    promoteCodeTrigger: endpoint.post('/v1/code/automations/:triggerId/promote').returns<CodeShadowReport>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getCodeShadowReports: (projectId: Id, options?: RequestOptions) =>
      request('getCodeShadowReports', { path: { projectId } }, options),
    /** What people did about one event the automation saw. */
    recordCodeShadowActual: (triggerId: Id, body: RecordCodeShadowActualRequest, options?: RequestOptions) =>
      request('recordCodeShadowActual', { path: { triggerId }, body }, options),
    /** A person promotes it to live; `conflict` when it is live already or nothing was observed. */
    promoteCodeTrigger: (triggerId: Id, options?: RequestOptions) =>
      request('promoteCodeTrigger', { path: { triggerId } }, options),
    // @gen:client
  }),
});
