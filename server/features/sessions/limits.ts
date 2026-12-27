/**
 * What a session may use (migration 0013; src/api/contract/code.ts › CodeSession.commands / machinesOff), set through
 * `updateCodeSession`, returned on the session's reads, copied to a fork:
 *
 *  - `commands`: how its commands run on this machine (./hosting.ts reads it when it opens the turn's host): the
 *    bubblewrap sandbox without the network, with it, or no sandbox. Null is the default (`DEFAULT_COMMAND_MODE`).
 *  - `machinesOff`: the machines the person turned off for this session (2026-11-26, after an agent dumped a
 *    test build onto the living-room Pi). Every machine is on until it is unticked; the machines tools (../machines/tool-port.ts) never
 *    list, run on or copy to one that is off.
 *  - `protections`: the supervisor protections this chat set over the project's (2026-12-10, migration 0038;
 *    ../supervisor/protections.ts reads them for its turns and its watch). A switch absent follows the project.
 *
 * A subagent works for its parent, so it takes the parent's limits: the nearest session up the chain that set
 * `commands`, and every ancestor's machines (`effectiveLimitsOf`).
 *
 * `free` is an admin's only (accounts phase 5: the machine the app runs on is Sandbox at most to anyone else): the
 * route refuses it to anyone else (`FREE_COMMANDS_REFUSED`), and a turn of theirs runs a `free` session's commands in
 * the default sandbox anyway (`commandModeFor`).
 */
import type { Kysely } from 'kysely';
import {
  CODE_COMMAND_MODES,
  DEFAULT_COMMAND_MODE,
  MAX_MACHINES_OFF,
  type CodeCommandMode,
} from '../../../src/api/contract/index.ts';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';
import { cleanProtections, type ProtectionLayer } from '../supervisor/protections.ts';
import { sessionsDb, type SessionOwner } from './store.ts';

export interface SessionLimits {
  readonly commands: CodeCommandMode | null;
  readonly machinesOff: readonly string[];
  readonly protections: ProtectionLayer;
}

const NO_LIMITS: SessionLimits = { commands: null, machinesOff: [], protections: {} };

/** A stored layer, cleaned (malformed reads as none). */
export function cleanSessionProtections(value: unknown): ProtectionLayer {
  try {
    return cleanProtections(typeof value === 'string' ? (JSON.parse(value) as unknown) : value);
  } catch {
    return {};
  }
}
/** How far up a subagent chain the limits are looked for (subagents nest a few deep at most). */
const MAX_DEPTH = 8;

/** A stored list, cleaned: strings, distinct, at most `MAX_MACHINES_OFF` (a malformed value reads as none). */
export function cleanMachinesOff(value: unknown): string[] {
  let list: unknown = value;
  if (typeof value === 'string') {
    try {
      list = JSON.parse(value) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const entry of list) {
    if (typeof entry !== 'string' || entry.length === 0 || entry.length > 120 || out.includes(entry)) continue;
    out.push(entry);
    if (out.length >= MAX_MACHINES_OFF) break;
  }
  return out;
}

const modeOf = (value: unknown): CodeCommandMode | null =>
  typeof value === 'string' && (CODE_COMMAND_MODES as readonly string[]).includes(value)
    ? (value as CodeCommandMode)
    : null;

/** The session's own limits (none for a session it cannot read). */
export async function sessionLimitsOf(db: Kysely<CoreTables>, sessionId: string): Promise<SessionLimits> {
  const row = await sessionsDb(db)
    .selectFrom('agent_sessions')
    .select(['commands', 'machines_off', 'protections'])
    .where('id', '=', sessionId)
    .executeTakeFirst();
  return row === undefined
    ? NO_LIMITS
    : {
        commands: modeOf(row.commands),
        machinesOff: cleanMachinesOff(row.machines_off),
        protections: cleanSessionProtections(row.protections),
      };
}

/**
 * The limits a session's tools run under: its own, then its parents' (a subagent works for its parent). `commands`
 * is the nearest one set, else the default; `machinesOff` is every ancestor's together.
 */
export async function effectiveLimitsOf(
  db: Kysely<CoreTables>,
  sessionId: string,
): Promise<{ readonly commands: CodeCommandMode; readonly machinesOff: ReadonlySet<string> }> {
  let commands: CodeCommandMode | null = null;
  const off = new Set<string>();
  let id: string | null = sessionId;
  for (let depth = 0; id !== null && depth < MAX_DEPTH; depth += 1) {
    const row: { commands: unknown; machines_off: unknown; parent_id: string | null } | undefined = await sessionsDb(db)
      .selectFrom('agent_sessions')
      .select(['commands', 'machines_off', 'parent_id'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (row === undefined) break;
    commands ??= modeOf(row.commands);
    for (const machineId of cleanMachinesOff(row.machines_off)) off.add(machineId);
    id = row.parent_id;
  }
  return { commands: commands ?? DEFAULT_COMMAND_MODE, machinesOff: off };
}

/** Sets what the patch names (absent: unchanged). */
export async function setSessionLimits(
  db: Kysely<CoreTables>,
  sessionId: string,
  patch: {
    readonly commands?: CodeCommandMode | null;
    readonly machinesOff?: readonly string[];
    readonly protections?: ProtectionLayer;
  },
): Promise<void> {
  if (patch.commands === undefined && patch.machinesOff === undefined && patch.protections === undefined) return;
  await sessionsDb(db)
    .updateTable('agent_sessions')
    .set({
      ...(patch.commands === undefined ? {} : { commands: modeOf(patch.commands) }),
      ...(patch.machinesOff === undefined ? {} : { machines_off: JSON.stringify(cleanMachinesOff(patch.machinesOff)) }),
      ...(patch.protections === undefined ? {} : { protections: JSON.stringify(cleanProtections(patch.protections)) }),
    })
    .where('id', '=', sessionId)
    .execute();
}

/** A fork keeps what its source may use. */
export async function copySessionLimits(db: Kysely<CoreTables>, fromId: string, toId: string): Promise<void> {
  await setSessionLimits(db, toId, await sessionLimitsOf(db, fromId));
}

/** The machines turned off for a session, as the machines tools read them (../machines/tool-port.ts `offFor`). */
export const machinesOffFor =
  (services: AppServices, owner: SessionOwner) =>
  (session: AgentSession): Promise<ReadonlySet<string>> =>
    withTenant(
      services.db,
      { userId: owner.userId, orgId: owner.orgId },
      async (db) => (await effectiveLimitsOf(db, session.id)).machinesOff,
    );

/** Why a person who is not one of this app's admins may not choose `free` (accounts phase 5). */
export const FREE_COMMANDS_REFUSED =
  'Only an admin of this app may run a session’s commands with no sandbox (Free): this machine is Sandbox only for you.';

/** The mode `principal`'s turn runs `mode` at: `free` only for an admin, the default sandbox for anyone else. */
export const commandModeFor = (principal: Principal, mode: CodeCommandMode): CodeCommandMode =>
  mode === 'free' && !isServerAdmin(principal) ? DEFAULT_COMMAND_MODE : mode;
