/**
 * Stub data for Admin › Governance (src/api/contract/governance.ts). ALL governance mock data lives here.
 * `populated` is a small app one month in: two projects under quotas with one start waiting, a blocked and
 * a clean scan, two features' spend with machine time, and a tier report with one row that carries no tier.
 * `empty` is a new app: no usage, no scans, no spend.
 */
import type {
  AiPolicyView,
  ComputeQuotasReport,
  GovernanceBlockList,
  CostReport,
  SafetyPolicy,
  SafetyScan,
  SafetyScansPage,
  TierReport,
  WebSearchSettingView,
  WebSearchTestResult,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { NO_ORG_BLOCKS, OPEN_AI_POLICY, SAMPLE_AI_POLICY, SAMPLE_ORG_BLOCK_LIST } from './code-data-trail.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const at = (minutesAgo: number) => new Date(MOCK_EPOCH_MS - minutesAgo * 60_000).toISOString();
const PERIOD = new Date(MOCK_EPOCH_MS).toISOString().slice(0, 7);
const ORG = 'org-001';
const WEB = 'project-web';
const API = 'project-api';

export const DEFAULT_SAFETY_POLICY: SafetyPolicy = {
  secrets: 'warn',
  advisoryBlockAt: 'high',
  advisoryWarnAt: 'moderate',
  licences: {
    permissive: 'off',
    'weak-copyleft': 'warn',
    'strong-copyleft': 'block',
    'network-copyleft': 'block',
    unknown: 'warn',
  },
};

const quotasPopulated: ComputeQuotasReport = {
  period: PERIOD,
  usage: [
    {
      scope: 'org',
      scopeId: ORG,
      label: 'Acme',
      machineMinutes: 1290.5,
      runningSandboxes: 3,
      quota: {
        scope: 'org',
        scopeId: ORG,
        maxMachineMinutes: 6000,
        maxConcurrentSandboxes: 4,
        overflow: 'queue',
        setAt: at(4000),
      },
    },
    {
      scope: 'project',
      scopeId: WEB,
      label: 'Web app',
      machineMinutes: 980,
      runningSandboxes: 2,
      quota: {
        scope: 'project',
        scopeId: WEB,
        maxMachineMinutes: 1000,
        maxConcurrentSandboxes: 2,
        overflow: 'queue',
        setAt: at(3000),
      },
    },
    { scope: 'project', scopeId: API, label: 'API server', machineMinutes: 310.5, runningSandboxes: 1, quota: null },
  ],
  waiting: [
    {
      jobId: 'sandbox-project-web-3',
      projectId: WEB,
      label: 'Sandbox for Web app',
      since: at(2),
      reason: { kind: 'concurrent', scope: 'project', running: 2, max: 2 },
    },
  ],
  machineRateUsdPerHour: 0.12,
};

const blocked: SafetyScan = {
  id: 'scan-002',
  projectId: WEB,
  trigger: 'commit',
  verdict: 'block',
  findings: [
    { kind: 'secret', action: 'block', file: 'src/config.ts', line: 12, rule: 'aws-access-key' },
    {
      kind: 'advisory',
      action: 'block',
      file: 'package-lock.json',
      packageName: 'left-pad',
      version: '1.0.0',
      advisoryId: 'GHSA-xxxx-0001',
      severity: 'critical',
      summary: 'Prototype pollution in left-pad',
    },
    {
      kind: 'licence',
      action: 'warn',
      file: 'package-lock.json',
      packageName: 'some-lib',
      licence: null,
      licenceClass: 'unknown',
    },
  ],
  filesScanned: 214,
  packagesScanned: 380,
  advisoryDbAt: at(600),
  at: at(30),
};

const clean: SafetyScan = {
  id: 'scan-001',
  projectId: API,
  trigger: 'import',
  verdict: 'pass',
  findings: [],
  filesScanned: 96,
  packagesScanned: 120,
  advisoryDbAt: at(600),
  at: at(300),
};

const spend = (calls: number, costUsd: number | null, unpricedCalls: number, machineMinutes: number) => ({
  calls,
  costUsd,
  unpricedCalls,
  machineMinutes,
  machineCostUsd: Math.round((machineMinutes / 60) * 0.12 * 100) / 100,
});

const costsPopulated: CostReport = {
  period: PERIOD,
  features: [
    {
      taskId: 'task-login',
      projectId: WEB,
      ...spend(42, 3.18, 1, 95),
      sessions: [
        { sessionId: 'session-001', title: 'Login form', userId: 'user-ana', ...spend(30, 2.4, 0, 60) },
        { sessionId: 'session-002', title: 'Login tests', userId: 'user-ben', ...spend(12, 0.78, 1, 35) },
      ],
    },
    {
      taskId: null,
      projectId: API,
      ...spend(8, 0.31, 0, 0),
      sessions: [{ sessionId: 'session-003', title: 'Read the API', userId: 'user-ana', ...spend(8, 0.31, 0, 0) }],
    },
  ],
  outsideSessions: spend(5, 0.05, 0, 210.5),
  machineRateUsdPerHour: 0.12,
};

const tiersPopulated: TierReport = {
  period: PERIOD,
  rows: [
    {
      tier: 'fast',
      role: 'summariser',
      calls: 120,
      okCalls: 118,
      failedCalls: 2,
      parkedCalls: 0,
      successRate: 118 / 120,
      costUsd: 0.42,
      unpricedCalls: 0,
    },
    {
      tier: 'standard',
      role: 'coder',
      calls: 64,
      okCalls: 58,
      failedCalls: 5,
      parkedCalls: 1,
      successRate: 58 / 64,
      costUsd: 6.1,
      unpricedCalls: 2,
    },
    {
      tier: 'strong',
      role: 'planner',
      calls: 6,
      okCalls: 6,
      failedCalls: 0,
      parkedCalls: 0,
      successRate: 1,
      costUsd: 2.75,
      unpricedCalls: 0,
    },
  ],
  untieredCalls: 1,
  untiered: [{ id: 'row-legacy-1', at: at(900), modelId: 'old-model', role: null, outcome: 'ok', costUsd: null }],
};

const forbidden = (what: string) => apiError('forbidden', `You can’t ${what} from here.`, 'mock-req-governance', false);

const SAMPLE_WEB_SEARCH: WebSearchSettingView = {
  provider: 'searxng',
  source: 'saved',
  searxngUrl: 'https://search.example.test',
  braveKeyHint: null,
  hubLinked: false,
  updatedAt: new Date(MOCK_EPOCH_MS).toISOString(),
  canChange: true,
};
/** Nothing chosen: the UI's default is SearXNG, off until an address is entered. */
const OPEN_WEB_SEARCH: WebSearchSettingView = {
  ...SAMPLE_WEB_SEARCH,
  provider: 'none',
  source: 'default',
  searxngUrl: null,
  updatedAt: null,
};

export function createGovernanceMocks() {
  const page = (scans: readonly SafetyScan[]): SafetyScansPage => ({
    policy: DEFAULT_SAFETY_POLICY,
    scans,
    advisoryDbAt: scans.length === 0 ? null : at(600),
  });
  return {
    getComputeQuotas: {
      populated: quotasPopulated,
      empty: { period: PERIOD, usage: [], waiting: [], machineRateUsdPerHour: null },
      error: forbidden('read compute quotas'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ComputeQuotasReport>,
    updateComputeQuota: {
      success: quotasPopulated,
      error: forbidden('set compute quotas'),
    } satisfies MockMutationVariants<ComputeQuotasReport>,
    getSafetyScans: {
      populated: page([blocked, clean]),
      empty: page([]),
      error: forbidden('read safety scans'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<SafetyScansPage>,
    updateSafetyPolicy: {
      success: page([blocked, clean]),
      error: forbidden('set the safety policy'),
    } satisfies MockMutationVariants<SafetyScansPage>,
    scanCodeProjectSafety: {
      success: clean,
      error: forbidden('scan a project'),
    } satisfies MockMutationVariants<SafetyScan>,
    getCostReport: {
      populated: costsPopulated,
      empty: {
        period: PERIOD,
        features: [],
        outsideSessions: { ...spend(0, null, 0, 0), machineCostUsd: null },
        machineRateUsdPerHour: null,
      },
      error: forbidden('read the cost report'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CostReport>,
    getTierReport: {
      populated: tiersPopulated,
      empty: { period: PERIOD, rows: [], untieredCalls: 0, untiered: [] },
      error: forbidden('read the tier report'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<TierReport>,
    getAiPolicy: {
      populated: SAMPLE_AI_POLICY,
      empty: OPEN_AI_POLICY,
      error: forbidden('read the AI policy'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<AiPolicyView>,
    updateAiPolicy: {
      success: SAMPLE_AI_POLICY,
      error: forbidden('set the AI policy'),
    } satisfies MockMutationVariants<AiPolicyView>,
    getOrgBlocks: {
      populated: SAMPLE_ORG_BLOCK_LIST,
      empty: NO_ORG_BLOCKS,
      error: forbidden('read the blocks'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<GovernanceBlockList>,
    updateOrgBlocks: {
      success: SAMPLE_ORG_BLOCK_LIST,
      error: forbidden('set the blocks'),
    } satisfies MockMutationVariants<GovernanceBlockList>,
    getWebSearchSetting: {
      populated: SAMPLE_WEB_SEARCH,
      empty: OPEN_WEB_SEARCH,
      error: forbidden('read the web search setting'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<WebSearchSettingView>,
    updateWebSearchSetting: {
      success: SAMPLE_WEB_SEARCH,
      error: forbidden('set the web search provider'),
    } satisfies MockMutationVariants<WebSearchSettingView>,
    testWebSearchSetting: {
      success: { outcome: 'ok', results: 5 },
      error: forbidden('test web search'),
    } satisfies MockMutationVariants<WebSearchTestResult>,
    // @gen:mock-variants
  };
}
