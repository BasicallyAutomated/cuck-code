/**
 * The supervisor's protections (backlog supervisor-behavior-configurable; the keys and what each one does:
 * src/api/contract/supervisor-status.ts › SUPERVISOR_PROTECTION_KEYS). Stored beside the thresholds, in the same two
 * layers (./migrations/0002_supervisor_protections.sql): per switch the project's value, else the organisation's, else
 * on. Each protection reads its switch where it fires, and off does nothing:
 *
 *  - the pass (./service.ts): loops, stalls, unanswered prompts, spend and a stuck queue in ./checks.ts, the progress
 *    check before the cheap model is asked; a workflow's stuck converge loop (./workflow-loops.ts) under loops;
 *  - a turn (read at its start, `turnProtections`): test protection and repro first turn their quality switches off
 *    (../quality/wiring.ts), loops and thought loops are the loop breaker's two halves (`turnLoopBreaker`, given by
 *    ../sessions/service.ts), unfinished work is the unfinished-work stop gate's own switch.
 *
 * A chat may set its own switches over the project's (2026-12-10, the chat's settings; `agent_sessions.protections`,
 * `chatProtectionLayer`): per switch the chat's, else its parent chat's (a subagent works for it), else the project's.
 */
import { randomUUID } from 'node:crypto';
import { DEFAULT_LOOP_BREAKER, type AgentSession, type LoopBreakerSettings } from '@cuckcode/agent-runtime';
import type { Kysely } from 'kysely';
import {
  SUPERVISOR_PROTECTION_KEYS,
  type SupervisorProtectionKey,
  type SupervisorProtectionValues,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { sessionsDb } from '../sessions/store.ts';
import { json, supervisorDb } from './repo.ts';

export type ProtectionLayer = Partial<SupervisorProtectionValues>;

export const ALL_PROTECTIONS_ON: SupervisorProtectionValues = Object.freeze(
  Object.fromEntries(SUPERVISOR_PROTECTION_KEYS.map((key) => [key, true])) as Record<SupervisorProtectionKey, boolean>,
);

/** Only known switches with boolean values (a stored row may carry stale or foreign keys). */
export function cleanProtections(raw: unknown): ProtectionLayer {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Partial<Record<SupervisorProtectionKey, boolean>> = {};
  const values = raw as Readonly<Record<string, unknown>>;
  for (const key of SUPERVISOR_PROTECTION_KEYS) {
    const value = values[key];
    if (typeof value === 'boolean') out[key] = value;
  }
  return out;
}

export interface ProtectionLayers {
  readonly organisation: ProtectionLayer;
  readonly project: ProtectionLayer;
  readonly effective: SupervisorProtectionValues;
}

/** The two layers and what they resolve to. `db` is system scope (the pass) or the person's tenant transaction. */
export async function protectionsFor(
  db: Kysely<CoreTables>,
  orgId: string | null,
  projectId: string,
): Promise<ProtectionLayers> {
  if (orgId === null) return { organisation: {}, project: {}, effective: ALL_PROTECTIONS_ON };
  const rows = await supervisorDb(db)
    .selectFrom('supervisor_thresholds')
    .select(['project_id', 'protections'])
    .where('org_id', '=', orgId)
    .where('project_id', 'in', ['', projectId])
    .execute();
  const layer = (id: string) => cleanProtections(json(rows.find((row) => row.project_id === id)?.protections ?? {}));
  const organisation = layer('');
  const project = projectId === '' ? {} : layer(projectId);
  return { organisation, project, effective: { ...ALL_PROTECTIONS_ON, ...organisation, ...project } };
}

/** Replaces one layer's switches (`projectId` '' is the organisation's own); its thresholds are left as they are. */
export async function saveProtections(
  db: Kysely<CoreTables>,
  scope: { readonly orgId: string; readonly projectId: string; readonly userId: string; readonly at: Date },
  values: unknown,
): Promise<void> {
  const protections = JSON.stringify(cleanProtections(values));
  await supervisorDb(db)
    .insertInto('supervisor_thresholds')
    .values({
      id: randomUUID(),
      org_id: scope.orgId,
      project_id: scope.projectId,
      thresholds: '{}',
      protections,
      updated_by: scope.userId,
      updated_at: scope.at,
    })
    .onConflict((conflict) =>
      conflict.columns(['org_id', 'project_id']).doUpdateSet({
        protections,
        updated_by: scope.userId,
        updated_at: scope.at,
      }),
    )
    .execute();
}

/**
 * The switches a turn of `principal`'s session in `projectId` runs under: the organisation's, the project's, then the
 * chat's own (`sessionId`, when given). Without the supervisor, or when the rows cannot be read (logged), every
 * protection is on: a failed read never turns one off.
 */
export async function turnProtections(
  services: AppServices,
  principal: Principal,
  projectId: string,
  sessionId?: string,
): Promise<SupervisorProtectionValues> {
  const orgId = principal.org?.id ?? null;
  if (orgId === null || !moduleRuns(services, 'supervisor')) return ALL_PROTECTIONS_ON;
  try {
    return await withTenant(services.db, { userId: principal.userId, orgId }, async (db) => {
      const { effective } = await protectionsFor(db, orgId, projectId);
      return sessionId === undefined ? effective : { ...effective, ...(await chatProtectionLayer(db, sessionId)) };
    });
  } catch (error) {
    services.log.warn({ err: error, projectId }, 'supervisor: the project’s protections were not read; all run');
    return ALL_PROTECTIONS_ON;
  }
}

/** A stored chat layer, cleaned (malformed reads as none). */
function storedLayer(raw: string): ProtectionLayer {
  try {
    return cleanProtections(json<unknown>(raw));
  } catch {
    return {};
  }
}

/** How far up a subagent chain a chat's switches are looked for. */
const MAX_CHAT_DEPTH = 8;

/** A chat's own switches: per switch the nearest set one up its subagent chain (none for a chat it cannot read). */
export async function chatProtectionLayer(db: Kysely<CoreTables>, sessionId: string): Promise<ProtectionLayer> {
  const layer: Partial<Record<SupervisorProtectionKey, boolean>> = {};
  let id: string | null = sessionId;
  for (let depth = 0; id !== null && depth < MAX_CHAT_DEPTH; depth += 1) {
    const row: { protections: string; parent_id: string | null } | undefined = await sessionsDb(db)
      .selectFrom('agent_sessions')
      .select(['protections', 'parent_id'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (row === undefined) break;
    for (const [key, on] of Object.entries(storedLayer(row.protections))) layer[key as SupervisorProtectionKey] ??= on;
    id = row.parent_id;
  }
  return layer;
}

/** The loop breaker of each turn (agent-runtime's loop/loop-breaker.ts): its halves are loops and thought loops. */
export const turnLoopBreaker =
  (services: AppServices, principal: Principal) =>
  async (session: AgentSession): Promise<LoopBreakerSettings | null> => {
    const on = await turnProtections(services, principal, session.projectId, session.id);
    if (!on.loops && !on.thoughtLoops) return null;
    return { ...DEFAULT_LOOP_BREAKER, repeats: on.loops, overthinking: on.thoughtLoops };
  };
