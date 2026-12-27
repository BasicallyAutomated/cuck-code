/**
 * The starting context's composer (round two, A5.42; docs/architecture/quality-program.md): ONE ordered list of slots
 * a session starts with, beside the working policy and the instruction files, so the in-hub agent and a Claude Code
 * run (its SessionStart: startup, resume and after a compaction) are told the same things in the same order.
 *
 *   rules       the quality rules whose items are on (packages/agent-runtime/src/policy/working-policy.ts)
 *   environment where commands run and the paired machines (./environment-facts.ts)
 *   resources   the project's linked databases and deployments with their notes (../databases/start-slot.ts)
 *   smoke       the project's init and smoke check, red first (HORIZON)
 *   plan        the plan and its Progress (HORIZON)
 *   acceptance  the open acceptance items (HORIZON)
 *   handoff     where the last session left off (HORIZON)
 *   fileLedger  the file-state ledger (HORIZON)
 *   map         the focus area's map (K3)
 *
 * `rules` and `environment` are the composer's own; every other slot is a lane's (server/features/quality/lanes/*). A
 * lane's slot runs only while its switch is on, and a slot with nothing to say (or that fails: logged) is left out, so
 * with every switch off (the benchmark's baseline arm) the composer adds the environment facts and nothing else. Those
 * are not a quality item: they are where commands run, true under every arm, so arms still differ only in what round
 * two adds (2026-11-26: a local model told nothing about its machine guessed one). The recitation trailer is not a slot here: it is added to each model call by
 * the runtime (packages/agent-runtime/src/quality › ContextShapePort).
 */
import {
  qualityPolicyText,
  QUALITY_RULES_LABEL,
  type AgentSession,
  type ContextSection,
} from '@cuckcode/agent-runtime';
import {
  START_CONTEXT_SLOTS,
  type QualitySwitches,
  type StartContextInput,
  type StartContextPart,
  type StartContextSlot,
  type StartContextSlotId,
} from '@cuckcode/agent-runtime/quality';
import type { FastifyBaseLogger } from 'fastify';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { resourcesSlot } from '../databases/start-slot.ts';
import { machinesToolPortOf } from '../machines/module.ts';
import { actorFor } from '../machines/service.ts';
import { machinesOffFor } from './limits.ts';
import { laneStartSlots, projectSwitches } from '../quality/wiring.ts';
import { environmentFactsText, readHostFacts } from './environment-facts.ts';

/** The composer's own slot: the quality rules of the items that are on (none on: nothing). */
export const RULES_SLOT: StartContextSlot = {
  id: 'rules',
  switch: null,
  render: ({ switches }) => {
    const text = qualityPolicyText(switches);
    return Promise.resolve(text === null ? null : { label: QUALITY_RULES_LABEL, text });
  },
};

/** Where commands run and which machines there are (./environment-facts.ts); the machines module absent: unknown. */
export const environmentSlot = (services: AppServices, principal: Principal): StartContextSlot => ({
  id: 'environment',
  switch: null,
  render: async ({ session }) => {
    const port = machinesToolPortOf(services, actorFor(principal), {
      offFor: machinesOffFor(services, { userId: principal.userId, orgId: principal.org?.id ?? null }),
    });
    const machines = port === undefined ? null : (await port.list(session)).visible;
    return { label: 'Environment', text: environmentFactsText(readHostFacts(), machines) };
  },
});

export interface ComposedPart extends StartContextPart {
  readonly slot: StartContextSlotId;
}

const placeOf = (id: StartContextSlotId): number => START_CONTEXT_SLOTS.indexOf(id);

/** The slots' parts, in `START_CONTEXT_SLOTS` order: only switched-on slots, only those with something to say. */
export async function composeStartContext(
  slots: readonly StartContextSlot[],
  input: StartContextInput,
  log: Pick<FastifyBaseLogger, 'warn'> | null = null,
): Promise<readonly ComposedPart[]> {
  const ordered = slots
    .map((slot, at) => ({ slot, at }))
    .sort((a, b) => placeOf(a.slot.id) - placeOf(b.slot.id) || a.at - b.at)
    .map((entry) => entry.slot);
  const parts: ComposedPart[] = [];
  for (const slot of ordered) {
    if (slot.switch !== null && !input.switches[slot.switch]) continue;
    const part = await slot.render(input).catch((error: unknown) => {
      log?.warn({ err: error, slot: slot.id }, 'sessions: a starting-context slot failed and was left out');
      return null;
    });
    if (part !== null && part.text.trim() !== '') parts.push({ ...part, slot: slot.id });
  }
  return parts;
}

/** A part as a section of the runtime's visible starting context. */
export function sectionOf(part: ComposedPart): ContextSection {
  if (part.slot === 'rules') return { kind: 'instructions', label: part.label, text: part.text, shown: true };
  if (part.slot === 'handoff') return { kind: 'handoff', label: part.label, text: part.text };
  return { kind: 'brief', label: part.label, text: part.text };
}

/** Every slot `principal`'s sessions get: the composer's own, then the lanes'. */
const slotsFor = (services: AppServices, principal: Principal): readonly StartContextSlot[] => [
  RULES_SLOT,
  environmentSlot(services, principal),
  resourcesSlot(services, principal),
  ...laneStartSlots(services, principal),
];

/** The composed sections for one in-hub turn (../sessions/service.ts › buildRuntime). */
export function startContextSections(
  services: AppServices,
  principal: Principal,
): (session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]> {
  const slots = slotsFor(services, principal);
  return async (session, signal) => {
    const switches: QualitySwitches = await projectSwitches(services, principal, session.projectId, session.id);
    const parts = await composeStartContext(slots, { session, switches, reason: 'startup', signal }, services.log);
    return parts.map(sectionOf);
  };
}

/** The composed text for a Claude Code run (./claude-context.ts), or null when no slot had anything to say. */
export async function startContextText(
  services: AppServices,
  principal: Principal,
  session: AgentSession,
  reason: StartContextInput['reason'],
  signal: AbortSignal,
): Promise<string | null> {
  const switches = await projectSwitches(services, principal, session.projectId, session.id);
  const parts = await composeStartContext(
    slotsFor(services, principal),
    { session, switches, reason, signal, engine: 'claude-code' },
    services.log,
  );
  if (parts.length === 0) return null;
  return parts.map((part) => (part.slot === 'rules' ? part.text : `## ${part.label}\n${part.text}`)).join('\n\n');
}

/** `sections` with the composed ones after them (none composed: the same sections). */
export function withStartContext(
  sections: ((session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>) | undefined,
  composed: (session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>,
): (session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]> {
  return async (session, signal) => [
    ...((await sections?.(session, signal)) ?? []),
    ...(await composed(session, signal)),
  ];
}
