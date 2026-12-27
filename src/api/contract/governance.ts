/**
 * Governance (A4b.6, A4b.8, A4b.11, A4b.12; DESIGN § Further ideas › Filling gaps 3 and 7, § AI spend per feature
 * and person, § Choosing the model for each job): what an organisation's managers read and set on Admin › Governance.
 *
 *   compute quotas   machine-minutes per month and concurrent sandboxes, per organisation and per project; a start
 *                    past a quota is refused, or waits in a visible queue, with the reason
 *   safety scans     the secret scan, the offline dependency advisory scan (from the lockfile) and licence classes,
 *                    run on commits and imports; the policy decides what blocks and what only warns
 *   cost per feature a feature's (task's) spend is the sum of its sessions', with machine time beside the dollars
 *   tier report      spend and success per model tier and role for a month; a row with no tier is named, never
 *                    counted as zero
 *
 * Who: `org.manage` in the current organisation (the same right that manages its AI accounts).
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { LedgerOutcome } from './ledger.ts';
import type { ModelRole, ModelTier } from './models.ts';
import type { AiPolicy, AiPolicyView, GovernanceBlockList, UpdateGovernanceBlocksRequest } from './data-trail.ts';

// ── compute quotas ──────────────────────────────────────────────────────────────────────────────────────────────

export type ComputeQuotaScope = 'org' | 'project';
/** What happens to a start past a concurrency quota. A month's minutes used up always refuses (it frees next month). */
export type ComputeOverflow = 'refuse' | 'queue';

export interface ComputeQuota {
  readonly scope: ComputeQuotaScope;
  readonly scopeId: Id;
  /** Machine-minutes per calendar month (UTC); null: no limit. */
  readonly maxMachineMinutes: number | null;
  /** Sandboxes running at once; null: no limit. */
  readonly maxConcurrentSandboxes: number | null;
  readonly overflow: ComputeOverflow;
  readonly setAt: IsoTimestamp;
}

/** Why a start waits or was refused: structured, so the panel words it in the reader's language. */
export type ComputeQuotaReason =
  | {
      readonly kind: 'concurrent';
      readonly scope: ComputeQuotaScope;
      readonly running: number;
      readonly max: number;
    }
  | {
      readonly kind: 'minutes';
      readonly scope: ComputeQuotaScope;
      readonly usedMinutes: number;
      readonly maxMinutes: number;
    };

export interface ComputeUsageRow {
  readonly scope: ComputeQuotaScope;
  readonly scopeId: Id;
  /** The project's name, or the organisation's. */
  readonly label: string;
  /** Machine-minutes this month (ended runs plus running ones up to now), one decimal. */
  readonly machineMinutes: number;
  readonly runningSandboxes: number;
  readonly quota: ComputeQuota | null;
}

export interface ComputeWaiter {
  readonly jobId: Id;
  readonly projectId: Id;
  readonly label: string;
  readonly since: IsoTimestamp;
  readonly reason: ComputeQuotaReason;
}

export interface ComputeQuotasReport {
  /** The month the minutes count over (`YYYY-MM`, UTC). */
  readonly period: string;
  /** The organisation first, then its projects (busiest first). */
  readonly usage: readonly ComputeUsageRow[];
  readonly waiting: readonly ComputeWaiter[];
  /** What an hour of machine time costs this organisation, when it set a rate (else time is shown as time). */
  readonly machineRateUsdPerHour: number | null;
}

export interface UpdateComputeQuotaRequest {
  readonly scope: ComputeQuotaScope;
  readonly scopeId: Id;
  readonly maxMachineMinutes: number | null;
  readonly maxConcurrentSandboxes: number | null;
  readonly overflow: ComputeOverflow;
  /** Only on the organisation's row: its machine-hour rate (null: none). */
  readonly machineRateUsdPerHour?: number | null;
}

// ── safety scans ────────────────────────────────────────────────────────────────────────────────────────────────

export type ScanAction = 'block' | 'warn' | 'off';
export type AdvisorySeverity = 'low' | 'moderate' | 'high' | 'critical';
export type LicenceClass = 'permissive' | 'weak-copyleft' | 'strong-copyleft' | 'network-copyleft' | 'unknown';
export type SafetyTrigger = 'commit' | 'import' | 'manual';
export type SafetyVerdict = 'pass' | 'warn' | 'block';
/** Every licence class, least restrictive first (the order the policy and a project's settings list them). */
export const SAFETY_LICENCE_CLASSES = [
  'permissive',
  'weak-copyleft',
  'strong-copyleft',
  'network-copyleft',
  'unknown',
] as const satisfies readonly LicenceClass[];
export const SCAN_ACTIONS = ['block', 'warn', 'off'] as const satisfies readonly ScanAction[];

export interface SafetyPolicy {
  readonly secrets: ScanAction;
  /** Advisories at or above this severity block; null: none block. */
  readonly advisoryBlockAt: AdvisorySeverity | null;
  /** Advisories at or above this severity (and below the block line) warn; null: none warn. */
  readonly advisoryWarnAt: AdvisorySeverity | null;
  /**
   * What each licence class does: the organisation's default. A project may set its own action for any class
   * (`CodeProjectSettings.licences`), which wins over this one in that project's scans.
   */
  readonly licences: Readonly<Record<LicenceClass, ScanAction>>;
}

export type SafetyFinding =
  | {
      readonly kind: 'secret';
      readonly action: Exclude<ScanAction, 'off'>;
      readonly file: string;
      readonly line: number;
      readonly rule: string;
    }
  | {
      readonly kind: 'advisory';
      readonly action: Exclude<ScanAction, 'off'>;
      readonly file: string;
      readonly packageName: string;
      readonly version: string;
      readonly advisoryId: string;
      readonly severity: AdvisorySeverity;
      readonly summary: string;
    }
  | {
      readonly kind: 'licence';
      readonly action: Exclude<ScanAction, 'off'>;
      readonly file: string;
      readonly packageName: string;
      /** The licence as declared (SPDX), or null when nothing declares one. */
      readonly licence: string | null;
      readonly licenceClass: LicenceClass;
    };

export interface SafetyScan {
  readonly id: Id;
  readonly projectId: Id;
  readonly trigger: SafetyTrigger;
  readonly verdict: SafetyVerdict;
  readonly findings: readonly SafetyFinding[];
  readonly filesScanned: number;
  readonly packagesScanned: number;
  /** When the offline advisory database was last imported; null: it is empty, so no advisory could be found. */
  readonly advisoryDbAt: IsoTimestamp | null;
  readonly at: IsoTimestamp;
}

export interface SafetyScansPage {
  readonly policy: SafetyPolicy;
  /** Newest first, at most 50. */
  readonly scans: readonly SafetyScan[];
  readonly advisoryDbAt: IsoTimestamp | null;
}

// ── cost per feature ────────────────────────────────────────────────────────────────────────────────────────────

/** Dollars that may be partly unknown: `costUsd` sums the priced calls, `unpricedCalls` counts the rest. */
export interface SpendFigures {
  readonly calls: number;
  /** Null when no call was priced: never a zero for "unknown". */
  readonly costUsd: number | null;
  readonly unpricedCalls: number;
  /** Machine-minutes from the fleet's job history, one decimal. */
  readonly machineMinutes: number;
  /** Machine time in dollars at the organisation's rate; null without a rate. */
  readonly machineCostUsd: number | null;
}

export interface SessionCost extends SpendFigures {
  readonly sessionId: Id;
  readonly title: string;
  readonly userId: Id;
}

export interface FeatureCost extends SpendFigures {
  /** The task (feature) the sessions were for; null: sessions linked to no task. */
  readonly taskId: string | null;
  readonly projectId: Id | null;
  /**
   * Set when the project was deleted: its sessions are gone, but its spend is history and stays, shown under the
   * project's last known name (`sessions` is then empty).
   */
  readonly deletedProject?: { readonly name: string };
  readonly sessions: readonly SessionCost[];
}

export interface CostReportQuery {
  /** `YYYY-MM` (UTC); default this month. */
  readonly period?: string;
  readonly projectId?: Id;
}

export interface CostReport {
  readonly period: string;
  readonly features: readonly FeatureCost[];
  /** Spend with no session (plain chat, a project-level call) and machine time no session ran. */
  readonly outsideSessions: SpendFigures;
  readonly machineRateUsdPerHour: number | null;
}

// ── tier report ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface TierReportRow {
  readonly tier: ModelTier;
  readonly role: ModelRole | null;
  readonly calls: number;
  readonly okCalls: number;
  readonly failedCalls: number;
  readonly parkedCalls: number;
  /** okCalls / calls, 0..1. */
  readonly successRate: number;
  readonly costUsd: number | null;
  readonly unpricedCalls: number;
}

/** A ledger row that carries no tier: listed by name so it is never mistaken for a zero. */
export interface UntieredRow {
  readonly id: Id;
  readonly at: IsoTimestamp;
  readonly modelId: string | null;
  readonly role: ModelRole | null;
  readonly outcome: LedgerOutcome;
  readonly costUsd: number | null;
}

export interface TierReport {
  readonly period: string;
  readonly rows: readonly TierReportRow[];
  /** How many rows had no tier (all of them, even past the listed ones). */
  readonly untieredCalls: number;
  /** The first 50 of them, newest first. */
  readonly untiered: readonly UntieredRow[];
}

export interface PeriodQuery {
  readonly period?: string;
}

// @gen:types

// ── web search provider ─────────────────────────────────────────────────────────────────────────────────────────

/** Where the agent's `web_search` goes: nowhere, a SearXNG instance, Brave Search, or the linked AutoHUB's own search. */
export type WebSearchProviderKind = 'none' | 'searxng' | 'brave' | 'autohub';
/** Where the provider in force comes from: a saved setting, the operator's environment, or nothing chosen yet. */
export type WebSearchSource = 'saved' | 'environment' | 'default';

export interface WebSearchSettingView {
  /** What is in force (a saved setting wins; else the environment; else `none`). */
  readonly provider: WebSearchProviderKind;
  readonly source: WebSearchSource;
  /** The SearXNG address saved (shown even when another provider is chosen, so switching back keeps it). */
  readonly searxngUrl: string | null;
  /** The tail of the saved Brave key (`…ab12`), never the key. */
  readonly braveKeyHint: string | null;
  /** Whether this app is linked to an AutoHUB right now (the AutoHUB choice needs it). */
  readonly hubLinked: boolean;
  readonly updatedAt: IsoTimestamp | null;
  readonly canChange: boolean;
}

export interface UpdateWebSearchSettingRequest {
  readonly provider: WebSearchProviderKind;
  /** SearXNG: its address (http or https). Absent: keep what is saved. */
  readonly searxngUrl?: string | null;
  /** Brave: a new key to seal in the vault; `null` removes the saved one; absent keeps it. */
  readonly braveKey?: string | null;
}

/** Why a test search did not return results, as a code the panel words in the reader's language. */
export type WebSearchTestOutcome = 'ok' | 'none' | 'unreachable' | 'failed' | 'not-linked' | 'not-granted' | 'blocked';

export interface WebSearchTestResult {
  readonly outcome: WebSearchTestOutcome;
  /** Results the test search returned (0 unless `ok`). */
  readonly results: number;
}

export const governanceApi = defineApi({
  endpoints: {
    getComputeQuotas: endpoint.get('/v1/governance/compute').returns<ComputeQuotasReport>(),
    updateComputeQuota: endpoint
      .put('/v1/governance/compute/quota')
      .body<UpdateComputeQuotaRequest>()
      .returns<ComputeQuotasReport>(),
    getSafetyScans: endpoint.get('/v1/governance/safety').returns<SafetyScansPage>(),
    updateSafetyPolicy: endpoint.put('/v1/governance/safety/policy').body<SafetyPolicy>().returns<SafetyScansPage>(),
    scanCodeProjectSafety: endpoint.post('/v1/governance/safety/projects/:projectId/scan').returns<SafetyScan>(),
    getCostReport: endpoint.get('/v1/governance/costs').query<CostReportQuery>().returns<CostReport>(),
    getTierReport: endpoint.get('/v1/governance/tiers').query<PeriodQuery>().returns<TierReport>(),
    /** The organisation's AI policy (A4b.1): vendors, models and ceilings every model call is held to. */
    getAiPolicy: endpoint.get('/v1/governance/ai-policy').returns<AiPolicyView>(),
    updateAiPolicy: endpoint.put('/v1/governance/ai-policy').body<AiPolicy>().returns<AiPolicyView>(),
    /** The organisation's blocks (A4b.4), which apply to every project of it. */
    getOrgBlocks: endpoint.get('/v1/governance/blocks').returns<GovernanceBlockList>(),
    updateOrgBlocks: endpoint
      .put('/v1/governance/blocks')
      .body<UpdateGovernanceBlocksRequest>()
      .returns<GovernanceBlockList>(),
    /** The web search provider setting (the app's owner sets it; env vars stay the default until one is saved). */
    getWebSearchSetting: endpoint.get('/v1/governance/web-search').returns<WebSearchSettingView>(),
    updateWebSearchSetting: endpoint
      .put('/v1/governance/web-search')
      .body<UpdateWebSearchSettingRequest>()
      .returns<WebSearchSettingView>(),
    /** One real search through the provider in force (never a saved query): did it answer, and why not. */
    testWebSearchSetting: endpoint.post('/v1/governance/web-search/test').returns<WebSearchTestResult>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getComputeQuotas: (options?: RequestOptions) => request('getComputeQuotas', {}, options),
    updateComputeQuota: (body: UpdateComputeQuotaRequest, options?: RequestOptions) =>
      request('updateComputeQuota', { body }, options),
    getSafetyScans: (options?: RequestOptions) => request('getSafetyScans', {}, options),
    updateSafetyPolicy: (body: SafetyPolicy, options?: RequestOptions) =>
      request('updateSafetyPolicy', { body }, options),
    scanCodeProjectSafety: (projectId: Id, options?: RequestOptions) =>
      request('scanCodeProjectSafety', { path: { projectId } }, options),
    getCostReport: (query: CostReportQuery, options?: RequestOptions) => request('getCostReport', { query }, options),
    getTierReport: (query: PeriodQuery, options?: RequestOptions) => request('getTierReport', { query }, options),
    getAiPolicy: (options?: RequestOptions) => request('getAiPolicy', {}, options),
    updateAiPolicy: (body: AiPolicy, options?: RequestOptions) => request('updateAiPolicy', { body }, options),
    getOrgBlocks: (options?: RequestOptions) => request('getOrgBlocks', {}, options),
    updateOrgBlocks: (body: UpdateGovernanceBlocksRequest, options?: RequestOptions) =>
      request('updateOrgBlocks', { body }, options),
    getWebSearchSetting: (options?: RequestOptions) => request('getWebSearchSetting', {}, options),
    updateWebSearchSetting: (body: UpdateWebSearchSettingRequest, options?: RequestOptions) =>
      request('updateWebSearchSetting', { body }, options),
    testWebSearchSetting: (options?: RequestOptions) => request('testWebSearchSetting', {}, options),
    // @gen:client
  }),
});
