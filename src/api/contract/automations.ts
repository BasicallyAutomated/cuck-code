/**
 * The server's own automations (DESIGN.md § Long-horizon › Hooks into automation; ledger A2b.1, A2b.5, A2b.6):
 *
 *  - TRIGGERS start work on a project: a SCHEDULE (once per slot; after downtime only the latest missed slot), a
 *    signed WEBHOOK in (Standard Webhooks: `webhook-id`, `webhook-timestamp`, `webhook-signature`; a bad signature,
 *    a timestamp outside five minutes or a replayed id is refused), or a MONITOR (a URL's health, a command's exit,
 *    a pattern in a log) that fires once per failing condition, after `debounce` failed checks in a row;
 *  - what a trigger starts is an optional session with a prompt, then its OUTPUTS: a report, a notification, a task,
 *    a branch ready for review, an outgoing signed webhook (retried with backoff, then marked failed);
 *  - everything runs on the durable queue (src/api/contract/queue.ts): a run that cannot go on PARKS with its
 *    reason and resumes when it clears.
 *
 * A webhook's address is `POST /v1/hooks/automations/<triggerId>` with the raw JSON body; it is not a contract
 * endpoint because its signature covers the exact bytes.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { QueuedRun } from './queue.ts';

export type ScheduleCadence =
  /** Every `minutes`, slots counted from the epoch (every 60 = on the hour, UTC). */
  | { readonly kind: 'every'; readonly minutes: number }
  /** Once a day at `atUtc` (`HH:MM`). */
  | { readonly kind: 'daily'; readonly atUtc: string };

export type MonitorCheck =
  /** Healthy while the URL answers `expectStatus` (any 2xx when null). */
  | { readonly kind: 'url'; readonly url: string; readonly expectStatus: number | null }
  /** Healthy while the command, run in the project's sandbox, exits 0. */
  | { readonly kind: 'command'; readonly command: string }
  /** Unhealthy while the last 500 lines of the log at `path` (in the project) match `pattern`. */
  | { readonly kind: 'log'; readonly path: string; readonly pattern: string };

export type TriggerSource =
  | { readonly kind: 'schedule'; readonly cadence: ScheduleCadence }
  | { readonly kind: 'webhook' }
  | {
      readonly kind: 'monitor';
      readonly check: MonitorCheck;
      readonly everySeconds: number;
      /** Failed checks in a row before it fires (1 fires on the first). */
      readonly debounce: number;
    };

export type AutomationOutput =
  | { readonly kind: 'report' }
  | { readonly kind: 'notification' }
  | { readonly kind: 'task'; readonly title: string }
  | { readonly kind: 'review_branch' }
  | { readonly kind: 'webhook'; readonly url: string };

export type AutomationOutputKind = AutomationOutput['kind'];

/** What a firing does: a session with `prompt` (none: outputs only), then each output in order. */
export interface TriggerAction {
  readonly prompt: string | null;
  readonly mode: 'plan' | 'ask' | 'acceptEdits';
  readonly outputs: readonly AutomationOutput[];
}

export interface CodeTrigger {
  readonly id: Id;
  readonly projectId: Id;
  readonly name: string;
  readonly enabled: boolean;
  readonly source: TriggerSource;
  readonly action: TriggerAction;
  /** The last 4 characters of its signing secret (the whole secret is shown once, at creation). */
  readonly secretPreview: string;
  /** A monitor's last check: null before its first; true healthy. Null for other sources. */
  readonly healthy: boolean | null;
  readonly lastFiredAt: IsoTimestamp | null;
  readonly createdAt: IsoTimestamp;
}

export interface CodeAutomationOutput {
  readonly id: Id;
  readonly triggerId: Id;
  readonly kind: Exclude<AutomationOutputKind, 'webhook'>;
  readonly title: string;
  readonly body: string;
  /** The branch of a `review_branch`; null otherwise. */
  readonly ref: string | null;
  readonly createdAt: IsoTimestamp;
}

export type WebhookDeliveryState = 'pending' | 'delivered' | 'failed';

export interface CodeWebhookDelivery {
  readonly id: Id;
  readonly triggerId: Id;
  /** The receiver's host (never the full URL: it may carry a token). */
  readonly host: string;
  readonly state: WebhookDeliveryState;
  readonly attempts: number;
  readonly lastStatus: number | null;
  readonly nextAttemptAt: IsoTimestamp | null;
  readonly createdAt: IsoTimestamp;
}

/** A project's automations: its triggers, its queued runs (waiting ones with their reason), and what they made. */
export interface CodeAutomations {
  readonly triggers: readonly CodeTrigger[];
  readonly runs: readonly QueuedRun[];
  readonly outputs: readonly CodeAutomationOutput[];
  readonly deliveries: readonly CodeWebhookDelivery[];
}

export interface CreateCodeTriggerRequest {
  readonly name: string;
  readonly source: TriggerSource;
  readonly action: TriggerAction;
  /**
   * Where it starts (A5.11, ./shadow.ts): `shadow` (the default) decides and records but makes nothing until a person
   * promotes it; `live` acts from its first event (the person creating it chose that).
   */
  readonly startIn?: 'shadow' | 'live' | undefined;
}

export interface CreatedCodeTrigger {
  readonly trigger: CodeTrigger;
  /** The signing secret (`whsec_…`), shown only now: incoming webhooks are signed with it, outgoing ones by it. */
  readonly secret: string;
  /** Where a webhook trigger is posted to (null for other sources). */
  readonly hookUrl: string | null;
}

export interface ResumeQueuedRunRequest {
  /** A new spending cap for a run parked on its budget (null: no cap); absent keeps the cap. */
  readonly maxCostUsd?: number | null;
}

export const automationsApi = defineApi({
  endpoints: {
    getCodeAutomations: endpoint.get('/v1/code/projects/:projectId/automations').returns<CodeAutomations>(),
    createCodeTrigger: endpoint
      .post('/v1/code/projects/:projectId/automations')
      .body<CreateCodeTriggerRequest>()
      .returns<CreatedCodeTrigger>(),
    deleteCodeTrigger: endpoint.delete('/v1/code/automations/:triggerId').returns<null>(),
    resumeQueuedRun: endpoint.post('/v1/code/runs/:runId/resume').body<ResumeQueuedRunRequest>().returns<QueuedRun>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getCodeAutomations: (projectId: Id, options?: RequestOptions) =>
      request('getCodeAutomations', { path: { projectId } }, options),
    createCodeTrigger: (projectId: Id, body: CreateCodeTriggerRequest, options?: RequestOptions) =>
      request('createCodeTrigger', { path: { projectId }, body }, options),
    deleteCodeTrigger: (triggerId: Id, options?: RequestOptions) =>
      request('deleteCodeTrigger', { path: { triggerId } }, options),
    resumeQueuedRun: (runId: Id, body: ResumeQueuedRunRequest, options?: RequestOptions) =>
      request('resumeQueuedRun', { path: { runId }, body }, options),
    // @gen:client
  }),
});
