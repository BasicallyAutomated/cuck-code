/**
 * The supervisor's status for a project (A2b.8) and the spend tripwire's for an organisation (A2b.13): the endpoints
 * around the events and findings of ./supervisor.ts (server/features/supervisor and /spend-tripwire). The Code tab's
 * supervisor chip reads both: the project's worst light, and whether the organisation's agents are paused.
 */
import type { SupervisorSignal } from './agents.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { SpendTripwireEvent, SupervisorActionKind, SupervisorEvent, SupervisorSignalKind } from './supervisor.ts';

/** What counts as stuck. Durations in minutes, money in US dollars. */
export interface SupervisorThresholdValues {
  readonly stalledMinutes: number;
  readonly loopRepeats: number;
  readonly loopWindowSteps: number;
  readonly unansweredMinutes: number;
  readonly burnUsd: number;
  readonly burnWindowMinutes: number;
  readonly queueStuckMinutes: number;
  /** 10 to 15: how often the cheap model judges a running session. */
  readonly judgeEveryMinutes: number;
  readonly escalateAfterMinutes: number;
}

/** The organisation's and the project's own values (each may set any of them), and what they resolve to. */
export interface SupervisorThresholdLayers {
  readonly organization: Partial<SupervisorThresholdValues>;
  readonly project: Partial<SupervisorThresholdValues>;
  readonly effective: SupervisorThresholdValues;
}

/**
 * The protections the supervisor and the turn loop apply, each a switch a project (or the organisation, for all its
 * projects) may turn off. Every one is on by default; off, it does nothing and says nothing.
 *
 *  - `testProtection`    existing tests, acceptance and spec files are read-only while implementing (tests first too)
 *  - `testsFollowRequest` a test pinning a behaviour the person asked to change may be updated with it, declared with
 *                        their words and never weakened, without a card; off, every edit of an existing test needs one
 *  - `reproFirst`        a bug fix starts with a repro test that fails on the tree before the fix
 *  - `unfinishedWork`    a reply that ends on a next step it did not take is sent back once, to do it or conclude
 *  - `loops`             the same call again and again: a note, then the turn ends; the supervisor flags a looping
 *                        agent, and holds a workflow whose converge loop never settles
 *  - `thoughtLoops`      long reasoning that changes nothing lowers the effort for a step or two
 *  - `stalls`            a running agent with no events for a while is nudged, then restarted
 *  - `unansweredPrompts` a permission prompt nobody answered is raised in the inbox
 *  - `spend`             money spent with no change, test or message is flagged
 *  - `stuckQueue`        a queued run that never starts is flagged
 *  - `progressCheck`     a cheap model reads a long turn's steps and says when it drifts from its goal
 */
export const SUPERVISOR_PROTECTION_KEYS = [
  'testProtection',
  'testsFollowRequest',
  'reproFirst',
  'unfinishedWork',
  'loops',
  'thoughtLoops',
  'stalls',
  'unansweredPrompts',
  'spend',
  'stuckQueue',
  'progressCheck',
  // A turn that changes what the person can use without touching the app's screens is sent back (2026-12-11).
  'uiFollows',
] as const;
export type SupervisorProtectionKey = (typeof SUPERVISOR_PROTECTION_KEYS)[number];
/** Each protection on (true) or off. */
export type SupervisorProtectionValues = Readonly<Record<SupervisorProtectionKey, boolean>>;

/** The organisation's and the project's own switches (each may set any of them), and what they resolve to. */
export interface SupervisorProtectionLayers {
  readonly organization: Partial<SupervisorProtectionValues>;
  readonly project: Partial<SupervisorProtectionValues>;
  readonly effective: SupervisorProtectionValues;
}

/** One watched agent of the project: a session, a subagent or a queued run. */
export interface SupervisedTarget {
  readonly key: string;
  readonly sessionId: Id | null;
  readonly health: SupervisorSignal;
  readonly signal: SupervisorSignalKind | null;
  readonly lastAction: SupervisorActionKind | null;
  readonly updatedAt: IsoTimestamp;
}

export interface CodeSupervisorStatus {
  readonly projectId: Id;
  /** The worst light of the project's targets (green when there are none). */
  readonly health: SupervisorSignal;
  readonly targets: readonly SupervisedTarget[];
  /** The latest steps, newest first. */
  readonly events: readonly SupervisorEvent[];
  readonly thresholds: SupervisorThresholdLayers;
  readonly protections: SupervisorProtectionLayers;
  readonly canEditProject: boolean;
  readonly canEditOrganization: boolean;
}

export interface UpdateSupervisorThresholdsRequest {
  readonly scope: 'project' | 'organization';
  /** The whole layer: keys left out fall back to the layer below. */
  readonly thresholds: Partial<SupervisorThresholdValues>;
}

export interface UpdateSupervisorProtectionsRequest {
  readonly scope: 'project' | 'organization';
  /** The whole layer: switches left out fall back to the layer below (the organisation's, then on). */
  readonly protections: Partial<SupervisorProtectionValues>;
}

// ── the spend tripwire ──────────────────────────────────────────────────────────────────────────────────────

export interface SpendTripwireSettings {
  readonly enabled: boolean;
  /** The multiple of the normal rate that trips it (above 1). */
  readonly factor: number;
  /** Below this rate (US dollars an hour) a quiet organisation is never tripped. */
  readonly floorUsdPerHour: number;
  /** The trailing window the rate is measured over, and the stretch before it the normal rate comes from. */
  readonly windowMinutes: number;
  readonly baselineHours: number;
}

/** One rolling-window rule: billed spend of `maxUsd` or more in any `windowMinutes` trips the wire. */
export interface SpendTripwireRule {
  readonly id: string;
  readonly windowMinutes: number;
  readonly maxUsd: number;
  readonly enabled: boolean;
}

/** A rule and its window now: the billed spend that counts against it, and the equivalent spend apart. */
export interface SpendTripwireRuleStatus extends SpendTripwireRule {
  readonly billedUsd: number;
  readonly equivalentUsd: number;
}

/** The settings a save may change: the rules, the grace after a resume, and the old rule's settings. */
export interface UpdateSpendTripwireRequest extends Partial<SpendTripwireSettings> {
  readonly rules?: readonly SpendTripwireRule[];
  readonly resumeGraceMinutes?: number;
  /** Turns the old rule on or off (saving its settings turns it on). */
  readonly relative?: boolean;
}

export interface SpendTripwireStatus {
  /** `tripped`: every agent in the organisation is paused until an admin resumes it. */
  readonly state: 'armed' | 'tripped' | 'off';
  readonly trip: SpendTripwireEvent | null;
  /** The rate now and the normal rate it is compared with (US dollars an hour). */
  readonly rateUsdPerHour: number;
  readonly baselineUsdPerHour: number;
  readonly settings: SpendTripwireSettings;
  /** The rules in force (the defaults until an admin saves some), each with its window's spend now. */
  readonly rules: readonly SpendTripwireRuleStatus[];
  /** After a resume the wire waits this long before it can trip again; until when it waits now (null: not waiting). */
  readonly resumeGraceMinutes: number;
  readonly graceUntil: IsoTimestamp | null;
  /** The old rule (factor x the normal rate, above the floor) is checked too: on only when an admin saved it. */
  readonly relative: boolean;
  readonly canManage: boolean;
}

export const supervisorStatusApi = defineApi({
  endpoints: {
    getCodeSupervisor: endpoint.get('/v1/code/projects/:projectId/supervisor').returns<CodeSupervisorStatus>(),
    updateCodeSupervisorThresholds: endpoint
      .put('/v1/code/projects/:projectId/supervisor/thresholds')
      .body<UpdateSupervisorThresholdsRequest>()
      .returns<CodeSupervisorStatus>(),
    updateCodeSupervisorProtections: endpoint
      .put('/v1/code/projects/:projectId/supervisor/protections')
      .body<UpdateSupervisorProtectionsRequest>()
      .returns<CodeSupervisorStatus>(),
    getSpendTripwire: endpoint.get('/v1/spend-tripwire').returns<SpendTripwireStatus>(),
    updateSpendTripwire: endpoint
      .put('/v1/spend-tripwire')
      .body<UpdateSpendTripwireRequest>()
      .returns<SpendTripwireStatus>(),
    resumeSpendTripwire: endpoint.post('/v1/spend-tripwire/resume').returns<SpendTripwireStatus>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getCodeSupervisor: (projectId: Id, options?: RequestOptions) =>
      request('getCodeSupervisor', { path: { projectId } }, options),
    updateCodeSupervisorThresholds: (
      projectId: Id,
      body: UpdateSupervisorThresholdsRequest,
      options?: RequestOptions,
    ) => request('updateCodeSupervisorThresholds', { path: { projectId }, body }, options),
    /** One layer of the protections (the project's needs `projects.manage`, the organisation's `org.manage`). */
    updateCodeSupervisorProtections: (
      projectId: Id,
      body: UpdateSupervisorProtectionsRequest,
      options?: RequestOptions,
    ) => request('updateCodeSupervisorProtections', { path: { projectId }, body }, options),
    getSpendTripwire: (options?: RequestOptions) => request('getSpendTripwire', {}, options),
    updateSpendTripwire: (body: UpdateSpendTripwireRequest, options?: RequestOptions) =>
      request('updateSpendTripwire', { body }, options),
    /** An admin lets the organisation's paused agents go on (the runs the trip parked are resumed). */
    resumeSpendTripwire: (options?: RequestOptions) => request('resumeSpendTripwire', {}, options),
    // @gen:client
  }),
});
