/**
 * Round two's quality switches over the API (A5.42; docs/architecture/quality-program.md): one switch per item of
 * the program, set per project. The items, tiers and defaults are packages/agent-runtime/src/quality/switches.ts
 * (tests/unit/quality/contract-pins.test.ts pins the two together); the server is server/features/quality.
 *
 *  - `getCodeProjectQuality`: every switch with its value and where the value came from: the run's benchmark arm
 *    (`CUCK_QUALITY_ARM`: shown, never stored), the project's own setting, or the tiered default.
 *  - `setCodeProjectQuality`: the project's own values; `null` puts a switch back to its default. Needs work access
 *    to the project. An arm set on the server still wins until it is unset (`arm` says so).
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export const CODE_QUALITY_SWITCH_KEYS = [
  'syntaxGate',
  'defaultDone',
  'stopGate',
  'testProtect',
  'assertionFlags',
  'reproFirst',
  'diffReviewer',
  'fileStateLedger',
  'sessionStart',
  'sessionEnd',
  'acceptanceList',
  'execPlan',
  'masking',
  'recitation',
  'claudeCodeHooks',
  'liveAnchors',
  'branchOverlay',
  'sessionMap',
  'contextualHeaders',
  'bestOfNOnFailure',
  'bestOfNHard',
  'planningRequired',
  'diffCap',
  'duplication',
  'mutationFeedback',
  'propertyTests',
  'runnerOutput',
  'mutationLateGate',
  'outcomes',
  'entropyPass',
] as const;
export type CodeQualitySwitchKey = (typeof CODE_QUALITY_SWITCH_KEYS)[number];

export const CODE_QUALITY_TIERS = ['A', 'B', 'C'] as const;
/** A: on by default; B: off until the benchmark says it helps; C: opt-in (costly). */
export type CodeQualityTier = (typeof CODE_QUALITY_TIERS)[number];

export const CODE_QUALITY_SOURCES = ['arm', 'project', 'default'] as const;
export type CodeQualitySource = (typeof CODE_QUALITY_SOURCES)[number];

export interface CodeQualitySwitch {
  readonly key: CodeQualitySwitchKey;
  /** The item's rank in the program. */
  readonly rank: number;
  readonly tier: CodeQualityTier;
  readonly on: boolean;
  readonly from: CodeQualitySource;
  /** The tiered default (what `null` puts it back to). */
  readonly defaultOn: boolean;
}

export interface CodeProjectQuality {
  readonly projectId: Id;
  /** Every switch, in the program's rank order. */
  readonly switches: readonly CodeQualitySwitch[];
  /** The benchmark arm the server runs under (it wins over the project's values), or null. */
  readonly arm: string | null;
  /** Whether the caller may change the project's values. */
  readonly canChange: boolean;
  /** When the project's values last changed; null: never (every switch is its default). */
  readonly updatedAt: IsoTimestamp | null;
}

export interface SetCodeProjectQualityRequest {
  /** Only the switches to change: a value, or null for the default. */
  readonly switches: Partial<Readonly<Record<CodeQualitySwitchKey, boolean | null>>>;
}

export const qualityApi = defineApi({
  endpoints: {
    getCodeProjectQuality: endpoint.get('/v1/code/projects/:projectId/quality').returns<CodeProjectQuality>(),
    setCodeProjectQuality: endpoint
      .patch('/v1/code/projects/:projectId/quality')
      .body<SetCodeProjectQualityRequest>()
      .returns<CodeProjectQuality>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getCodeProjectQuality: (projectId: Id, options?: RequestOptions) =>
      request('getCodeProjectQuality', { path: { projectId } }, options),
    /** The project's own values (null: back to the default); work access to the project. */
    setCodeProjectQuality: (projectId: Id, body: SetCodeProjectQualityRequest, options?: RequestOptions) =>
      request('setCodeProjectQuality', { path: { projectId }, body }, options),
    // @gen:client
  }),
});
