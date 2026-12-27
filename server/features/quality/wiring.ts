/**
 * Round two's seams for one person's sessions (docs/architecture/quality-program.md): the switches a session runs
 * under and the quality bundle its turn loop is given (`qualityHooksFor`), from each lane's own wiring (./lanes/*).
 *
 *  - Switches: the server's benchmark arm (`CUCK_QUALITY_ARM`), then the project's own values (./settings.ts), then
 *    the tiered defaults, switch by switch. A project whose row cannot be read runs the defaults (logged), never
 *    every switch on or off by accident. Then the supervisor's protections (../supervisor/protections.ts): test
 *    protection off turns `testProtect` and `assertionFlags` off, repro first off `reproFirst` (a switch the arm
 *    pins is the arm's). The unfinished-work stop gate asks its own protection. A session writing its tests in
 *    tests-first mode runs its turns with `stopGate` off (its tests must fail until approved; the mode checks them).
 *  - Ports: each lane's (./lanes/<lane>.ts) where it gives one, the runtime's stub elsewhere. Each port has ONE
 *    owning lane; stop gates and start slots add up.
 *
 * Removing round two: this folder, its line in ../index.ts, and its calls in ../sessions/service.ts and
 * ../sessions/claude-context.ts.
 */
import {
  parseQualityArm,
  qualityHooks,
  resolveQualitySwitches,
  type QualityArm,
  type QualityHooks,
  type QualitySwitchKey,
  type QualitySwitches,
  type StartContextSlot,
} from '@cuckcode/agent-runtime/quality';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { contextQuality } from './lanes/context.ts';
import { gateQuality } from './lanes/gate.ts';
import { horizonQuality } from './lanes/horizon.ts';
import { hygieneQuality } from './lanes/hygiene.ts';
import { k3Quality } from './lanes/k3.ts';
import { reviewQuality } from './lanes/review.ts';
import { testsQuality } from './lanes/tests.ts';
import type { QualityLane, QualityLaneWiring } from './lanes/types.ts';
import { readProjectQuality } from './settings.ts';
import { turnProtections } from '../supervisor/protections.ts';
import { testsFirstPhaseOf } from '../tests-first/access.ts';

/** The lanes, in the order their stop gates and slots are merged (the runtime then orders the gates by id). */
export const QUALITY_LANES: readonly QualityLane[] = [
  gateQuality,
  testsQuality,
  horizonQuality,
  contextQuality,
  reviewQuality,
  hygieneQuality,
  k3Quality,
];

const arms = new Map<string, QualityArm | null>();

/** The server's benchmark arm (config validated it at boot), or null. */
export function qualityArmOf(services: AppServices): QualityArm | null {
  const raw = services.config.CUCK_QUALITY_ARM;
  if (raw === undefined) return null;
  let arm = arms.get(raw);
  if (arm === undefined) {
    arm = parseQualityArm(raw);
    arms.set(raw, arm);
  }
  return arm;
}

/** The quality switches a supervisor protection turns off with it. */
const PROTECTION_SWITCHES = {
  testProtection: ['testProtect', 'assertionFlags'],
  reproFirst: ['reproFirst'],
} as const satisfies Readonly<Record<string, readonly QualitySwitchKey[]>>;

/**
 * The switches `principal`'s sessions in `projectId` run under now; with `sessionId`, that chat's (its own supervisor
 * protections over the project's, ../supervisor/protections.ts).
 */
export async function projectSwitches(
  services: AppServices,
  principal: Principal,
  projectId: string,
  sessionId?: string,
): Promise<QualitySwitches> {
  const arm = qualityArmOf(services);
  const orgId = principal.org?.id ?? null;
  if (orgId === null) return resolveQualitySwitches({ arm }).switches;
  const stored = await withTenant(services.db, { userId: principal.userId, orgId }, (db) =>
    readProjectQuality(db, { orgId, projectId }),
  ).catch((error: unknown) => {
    services.log.warn({ err: error, projectId }, 'quality: the project’s switches were not read; the defaults run');
    return null;
  });
  const resolved = resolveQualitySwitches({ project: stored?.switches ?? null, arm });
  const protections = await turnProtections(services, principal, projectId, sessionId);
  const off = new Set<QualitySwitchKey>([
    ...(protections.testProtection ? [] : PROTECTION_SWITCHES.testProtection),
    ...(protections.reproFirst ? [] : PROTECTION_SWITCHES.reproFirst),
  ]);
  if (off.size === 0) return resolved.switches;
  const switches: Record<QualitySwitchKey, boolean> = { ...resolved.switches };
  for (const key of off) if (resolved.from[key] !== 'arm') switches[key] = false;
  return switches;
}

/** Every lane's wiring for `principal`, merged: the first lane to give a port owns it; gates and slots add up. */
export function laneWiring(services: AppServices, principal: Principal): QualityLaneWiring {
  const wired = QUALITY_LANES.map((lane) => lane(services, principal));
  const first = <K extends keyof QualityLaneWiring>(key: K): QualityLaneWiring[K] | undefined =>
    wired.find((entry) => entry[key] !== undefined)?.[key];
  const syntaxGate = first('syntaxGate');
  const testProtect = first('testProtect');
  const doneGate = first('doneGate');
  const reviewer = first('reviewer');
  const fileState = first('fileState');
  const context = first('context');
  return {
    ...(syntaxGate === undefined ? {} : { syntaxGate }),
    ...(testProtect === undefined ? {} : { testProtect }),
    ...(doneGate === undefined ? {} : { doneGate }),
    ...(reviewer === undefined ? {} : { reviewer }),
    ...(fileState === undefined ? {} : { fileState }),
    ...(context === undefined ? {} : { context }),
    stopGates: wired.flatMap((entry) => entry.stopGates ?? []),
    startSlots: wired.flatMap((entry) => entry.startSlots ?? []),
  };
}

/** The quality bundle a turn of `principal`'s sessions is given (../sessions/service.ts › buildRuntime). */
export function qualityHooksFor(services: AppServices, principal: Principal): QualityHooks {
  const { startSlots: _slots, ...ports } = laneWiring(services, principal);
  return qualityHooks({
    ...ports,
    switches: async (session) => {
      const switches = await projectSwitches(services, principal, session.projectId, session.id);
      // Tests-first writing (../tests-first/access.ts): the new tests are meant to fail until the person approves them,
      // and the app proves that when the turn ends. The done gate sent such a turn back to make them pass, then ended
      // it not done, so the proof never ran: while writing, the turn's end is the mode's.
      if (switches.stopGate && (await testsFirstPhaseOf(services, principal, session.id)) === 'writing')
        return { ...switches, stopGate: false };
      return switches;
    },
    unfinishedWork: async (session) =>
      (await turnProtections(services, principal, session.projectId, session.id)).unfinishedWork,
  });
}

/** The lanes' starting-context slots for `principal` (the composer adds its own `rules` slot). */
export const laneStartSlots = (services: AppServices, principal: Principal): readonly StartContextSlot[] =>
  laneWiring(services, principal).startSlots ?? [];
