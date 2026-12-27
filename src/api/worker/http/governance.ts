/** Governance over HTTP (src/api/contract/governance.ts): the zod schemas the server and HttpBackend validate with. */
import * as z from 'zod';
import type {
  AdvisorySeverity,
  ComputeOverflow,
  ComputeQuotaScope,
  governanceApi,
  LicenceClass,
  ScanAction,
  SafetyTrigger,
  SafetyVerdict,
  WebSearchProviderKind,
} from '../../contract/index.ts';
import { count, id, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';
import { ROLES, TIERS } from './models.ts';
import { aiPolicyViewSchema, governanceBlockListSchema } from './data-trail.ts';

const SCOPES = ['org', 'project'] as const satisfies readonly ComputeQuotaScope[];
const OVERFLOWS = ['refuse', 'queue'] as const satisfies readonly ComputeOverflow[];
const ACTIONS = ['block', 'warn', 'off'] as const satisfies readonly ScanAction[];
const SHOWN = ['block', 'warn'] as const satisfies readonly ScanAction[];
export const SEVERITIES = ['low', 'moderate', 'high', 'critical'] as const satisfies readonly AdvisorySeverity[];
export const LICENCE_CLASSES = [
  'permissive',
  'weak-copyleft',
  'strong-copyleft',
  'network-copyleft',
  'unknown',
] as const satisfies readonly LicenceClass[];
const TRIGGERS = ['commit', 'import', 'manual'] as const satisfies readonly SafetyTrigger[];
const VERDICTS = ['pass', 'warn', 'block'] as const satisfies readonly SafetyVerdict[];
const PERIOD = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const minutes = z.number().nonnegative();
const money = z.number().nonnegative();

export const computeQuotaSchema = z
  .object({
    scope: z.enum(SCOPES),
    scopeId: id,
    maxMachineMinutes: count.nullable(),
    maxConcurrentSandboxes: count.nullable(),
    overflow: z.enum(OVERFLOWS),
    setAt: timestamp,
  })
  .readonly();

export const computeQuotaReasonSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('concurrent'), scope: z.enum(SCOPES), running: count, max: count }).readonly(),
  z.object({ kind: z.literal('minutes'), scope: z.enum(SCOPES), usedMinutes: minutes, maxMinutes: count }).readonly(),
]);

export const computeQuotasReportSchema = z
  .object({
    period: PERIOD,
    usage: z
      .array(
        z
          .object({
            scope: z.enum(SCOPES),
            scopeId: id,
            label: z.string(),
            machineMinutes: minutes,
            runningSandboxes: count,
            quota: computeQuotaSchema.nullable(),
          })
          .readonly(),
      )
      .readonly(),
    waiting: z
      .array(
        z
          .object({ jobId: id, projectId: id, label: z.string(), since: timestamp, reason: computeQuotaReasonSchema })
          .readonly(),
      )
      .readonly(),
    machineRateUsdPerHour: money.nullable(),
  })
  .readonly();

export const updateComputeQuotaRequestSchema = z
  .object({
    scope: z.enum(SCOPES),
    scopeId: id,
    maxMachineMinutes: z.number().int().min(0).max(10_000_000).nullable(),
    maxConcurrentSandboxes: z.number().int().min(0).max(10_000).nullable(),
    overflow: z.enum(OVERFLOWS),
    machineRateUsdPerHour: z.number().min(0).max(100_000).nullable().exactOptional(),
  })
  .readonly();

export const safetyPolicySchema = z
  .object({
    secrets: z.enum(ACTIONS),
    advisoryBlockAt: z.enum(SEVERITIES).nullable(),
    advisoryWarnAt: z.enum(SEVERITIES).nullable(),
    licences: z
      .object({
        permissive: z.enum(ACTIONS),
        ['weak-copyleft' as const]: z.enum(ACTIONS),
        ['strong-copyleft' as const]: z.enum(ACTIONS),
        ['network-copyleft' as const]: z.enum(ACTIONS),
        unknown: z.enum(ACTIONS),
      })
      .readonly(),
  })
  .readonly();

export const safetyFindingSchema = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('secret'), action: z.enum(SHOWN), file: z.string(), line: count, rule: z.string() })
    .readonly(),
  z
    .object({
      kind: z.literal('advisory'),
      action: z.enum(SHOWN),
      file: z.string(),
      packageName: z.string(),
      version: z.string(),
      advisoryId: z.string(),
      severity: z.enum(SEVERITIES),
      summary: z.string(),
    })
    .readonly(),
  z
    .object({
      kind: z.literal('licence'),
      action: z.enum(SHOWN),
      file: z.string(),
      packageName: z.string(),
      licence: z.string().nullable(),
      licenceClass: z.enum(LICENCE_CLASSES),
    })
    .readonly(),
]);

export const safetyScanSchema = z
  .object({
    id,
    projectId: id,
    trigger: z.enum(TRIGGERS),
    verdict: z.enum(VERDICTS),
    findings: z.array(safetyFindingSchema).readonly(),
    filesScanned: count,
    packagesScanned: count,
    advisoryDbAt: timestamp.nullable(),
    at: timestamp,
  })
  .readonly();

export const safetyScansPageSchema = z
  .object({
    policy: safetyPolicySchema,
    scans: z.array(safetyScanSchema).readonly(),
    advisoryDbAt: timestamp.nullable(),
  })
  .readonly();

const spendShape = {
  calls: count,
  costUsd: z.number().nullable(),
  unpricedCalls: count,
  machineMinutes: minutes,
  machineCostUsd: z.number().nullable(),
};

export const costReportSchema = z
  .object({
    period: PERIOD,
    features: z
      .array(
        z
          .object({
            ...spendShape,
            taskId: z.string().nullable(),
            projectId: id.nullable(),
            sessions: z
              .array(z.object({ ...spendShape, sessionId: id, title: z.string(), userId: id }).readonly())
              .readonly(),
          })
          .readonly(),
      )
      .readonly(),
    outsideSessions: z.object(spendShape).readonly(),
    machineRateUsdPerHour: money.nullable(),
  })
  .readonly();

export const costReportQuerySchema = z
  .object({ period: PERIOD.exactOptional(), projectId: id.exactOptional() })
  .readonly();
export const periodQuerySchema = z.object({ period: PERIOD.exactOptional() }).readonly();

export const tierReportSchema = z
  .object({
    period: PERIOD,
    rows: z
      .array(
        z
          .object({
            tier: z.enum(TIERS),
            role: z.enum(ROLES).nullable(),
            calls: count,
            okCalls: count,
            failedCalls: count,
            parkedCalls: count,
            successRate: z.number().min(0).max(1),
            costUsd: z.number().nullable(),
            unpricedCalls: count,
          })
          .readonly(),
      )
      .readonly(),
    untieredCalls: count,
    untiered: z
      .array(
        z
          .object({
            id,
            at: timestamp,
            modelId: z.string().nullable(),
            role: z.enum(ROLES).nullable(),
            outcome: z.enum(['ok', 'failed', 'parked']),
            costUsd: z.number().nullable(),
          })
          .readonly(),
      )
      .readonly(),
  })
  .readonly();

export const WEB_SEARCH_PROVIDERS = [
  'none',
  'searxng',
  'brave',
  'autohub',
] as const satisfies readonly WebSearchProviderKind[];

export const webSearchSettingViewSchema = z
  .object({
    provider: z.enum(WEB_SEARCH_PROVIDERS),
    source: z.enum(['saved', 'environment', 'default']),
    searxngUrl: z.string().nullable(),
    braveKeyHint: z.string().nullable(),
    hubLinked: z.boolean(),
    updatedAt: timestamp.nullable(),
    canChange: z.boolean(),
  })
  .readonly();

export const updateWebSearchSettingSchema = z
  .object({
    provider: z.enum(WEB_SEARCH_PROVIDERS),
    searxngUrl: z.string().max(500).nullable().exactOptional(),
    braveKey: z.string().min(8).max(500).nullable().exactOptional(),
  })
  .readonly();

export const webSearchTestResultSchema = z
  .object({
    outcome: z.enum(['ok', 'none', 'unreachable', 'failed', 'not-linked', 'not-granted', 'blocked']),
    results: count,
  })
  .readonly();

// @gen:schemas

export const governanceHttp = {
  getComputeQuotas: computeQuotasReportSchema,
  updateComputeQuota: computeQuotasReportSchema,
  getSafetyScans: safetyScansPageSchema,
  updateSafetyPolicy: safetyScansPageSchema,
  scanCodeProjectSafety: safetyScanSchema,
  getCostReport: costReportSchema,
  getTierReport: tierReportSchema,
  getAiPolicy: aiPolicyViewSchema,
  updateAiPolicy: aiPolicyViewSchema,
  getOrgBlocks: governanceBlockListSchema,
  updateOrgBlocks: governanceBlockListSchema,
  getWebSearchSetting: webSearchSettingViewSchema,
  updateWebSearchSetting: webSearchSettingViewSchema,
  testWebSearchSetting: webSearchTestResultSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof governanceApi>;
