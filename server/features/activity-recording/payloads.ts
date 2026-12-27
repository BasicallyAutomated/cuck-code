/**
 * What the local app tells a linked hub about its own work (P.15, the app half; DESIGN § Project insights), as the
 * payloads of `insight` and `attention` link rows. The wire shapes and their parsers live in the SDK
 * (packages/sdk/src/hub/insight.ts, `@cuckcode/sdk/hub`), which the hub's plugin vendors; this file names them the
 * way the producers here read them, and builds them. Spend rows keep their own payload (packages/sdk/src/hub/spend.ts).
 */
import {
  HUB_ATTENTION_CATEGORIES,
  HUB_ATTENTION_SCHEMA,
  HUB_ATTENTION_VERSION,
  HUB_INSIGHT_MEASURES,
  HUB_INSIGHT_SCHEMA,
  HUB_INSIGHT_VERSION,
  type HubAssistEditInsight,
  type HubAttentionCategory,
  type HubAttentionPayload,
  type HubDeployChanges,
  type HubDeployInsight,
  type HubInsightJob,
  type HubInsightMeasure,
  type HubInsightPayload,
  type HubInsightPlace,
  type HubReviewWaitInsight,
  type HubTestRunInsight,
  type HubToolCallInsight,
} from '../../../packages/sdk/src/hub/insight.ts';

export const INSIGHT_SCHEMA = HUB_INSIGHT_SCHEMA;
export const INSIGHT_VERSION = HUB_INSIGHT_VERSION;
export const ATTENTION_SCHEMA = HUB_ATTENTION_SCHEMA;
export const ATTENTION_VERSION = HUB_ATTENTION_VERSION;
export const INSIGHT_MEASURES = HUB_INSIGHT_MEASURES;
export const ATTENTION_CATEGORIES = HUB_ATTENTION_CATEGORIES;

export type InsightMeasure = HubInsightMeasure;
export type InsightPlace = HubInsightPlace;
export type InsightJob = HubInsightJob;
export type ToolCallInsight = HubToolCallInsight;
export type TestRunInsight = HubTestRunInsight;
export type ReviewWaitInsight = HubReviewWaitInsight;
export type AssistEditInsight = HubAssistEditInsight;
export type DeployInsight = HubDeployInsight;
export type DeployChanges = HubDeployChanges;
export type InsightPayload = HubInsightPayload;
export type AttentionCategory = HubAttentionCategory;
export type AttentionPayload = HubAttentionPayload;

/** The body of one insight, without the schema head (the producers add it). */
export type InsightBody = DistributiveOmit<InsightPayload, 'schema' | 'version'>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** One insight's payload, stamped with the hub job its project is linked to (none: the row names no job). */
export const insightPayload = (body: InsightBody, job: InsightJob | null = null): InsightPayload => ({
  schema: INSIGHT_SCHEMA,
  version: INSIGHT_VERSION,
  ...body,
  ...(job?.launchSiteJobId === undefined || job.hubBusinessId === undefined
    ? {}
    : { launchSiteJobId: job.launchSiteJobId, hubBusinessId: job.hubBusinessId }),
});

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

export function attentionPayload(item: Omit<AttentionPayload, 'schema' | 'version'>): AttentionPayload {
  return {
    schema: ATTENTION_SCHEMA,
    version: ATTENTION_VERSION,
    ...item,
    title: clip(item.title, 200),
    body: clip(item.body, 500),
  };
}
