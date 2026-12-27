/**
 * What happens when a canary is seen (A3.19): the ONE writer of `project_canary_trips`, on the system handle.
 *
 *   trip       records where it was seen (never the value), stops every running turn of the project's sessions,
 *                stops its sandbox (through ./watch.ts's port), and files a `canary` inbox item, urgent and pushed, for
 *                each person whose session was stopped and for the project's owner or creator. One open trip per project: a second sighting adds to its trail of sessions.
 *   blocked    whether the project has an open trip: its sessions' model calls are refused (./guard.ts) and its
 *                sandbox is not made again (server/features/sandboxes › useCanaries) until it is cleared.
 *   clear      someone who may manage the project clears it (the person checked what ran first).
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../../core/db/database.ts';
import type { AppServices } from '../../../core/module.ts';
import { fileItem } from '../../attention/service.ts';
import { liveTurnsOf } from '../../sessions/live.ts';
import { canaryDb, type CanarySeenIn, type CanarySource, type TripRow } from './repo.ts';

export interface Sighting {
  readonly projectId: string;
  readonly source: CanarySource;
  readonly seenIn: CanarySeenIn;
  readonly host: string | null;
  readonly sessionId: string | null;
  readonly sandboxId: string | null;
}

export interface TripOutcome {
  readonly tripId: string;
  readonly created: boolean;
  readonly killedSessions: readonly string[];
  readonly flagged: readonly string[];
}

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type ReadTables = {
  agent_sessions: { id: string; user_id: string; org_id: string | null; project_id: string };
  code_projects: { id: string; org_id: string | null; owner_id: string | null; created_by: string | null };
};
const readDb = (db: Kysely<CoreTables>) => db.$extendTables<ReadTables>();

const SEEN: Readonly<Record<CanarySeenIn, string>> = {
  target: 'in the address of a request leaving its sandbox',
  headers: 'in the headers of a request leaving its sandbox',
  body: 'in the body of a request leaving its sandbox',
  tunnel: 'in a connection leaving its sandbox',
  system: 'in the instructions sent to a model',
  message: 'in a message sent to a model',
  tool_result: 'in a tool result sent to a model',
  tool_input: 'in a tool call sent to a model',
};

/** The sandbox port the trip uses (the sandboxes module's; absent in a test without a runner). */
export interface TripSandboxes {
  stop(projectId: string): Promise<void>;
}

const sandboxPorts = new WeakMap<AppServices, TripSandboxes>();

export function useTripSandboxes(services: AppServices, port: TripSandboxes | null): void {
  if (port === null) sandboxPorts.delete(services);
  else sandboxPorts.set(services, port);
}

export async function openTrip(services: AppServices, projectId: string): Promise<TripRow | null> {
  return (
    (await canaryDb(services.db)
      .selectFrom('project_canary_trips')
      .selectAll()
      .where('project_id', '=', projectId)
      .where('state', '=', 'open')
      .orderBy('tripped_at', 'desc')
      .executeTakeFirst()) ?? null
  );
}

export async function blocked(services: AppServices, projectId: string): Promise<boolean> {
  return (await openTrip(services, projectId)) !== null;
}

/** Stops the running turn of every session of the project (and `also`); answers the sessions it stopped. */
async function stopSessions(services: AppServices, projectId: string, also: string | null): Promise<string[]> {
  const rows = await readDb(services.db)
    .selectFrom('agent_sessions')
    .select(['id', 'user_id'])
    .where('project_id', '=', projectId)
    .execute();
  const live = liveTurnsOf(services);
  const stopped: string[] = [];
  for (const row of rows) {
    const turn = live.running(row.id);
    if (turn !== null && live.cancel(turn)) stopped.push(row.id);
    else if (row.id === also) stopped.push(row.id);
  }
  return stopped;
}

export async function trip(services: AppServices, sighting: Sighting): Promise<TripOutcome> {
  const db = canaryDb(services.db);
  const project = await readDb(services.db)
    .selectFrom('code_projects')
    .select(['id', 'org_id', 'owner_id', 'created_by'])
    .where('id', '=', sighting.projectId)
    .executeTakeFirst();
  if (project === undefined) return { tripId: '', created: false, killedSessions: [], flagged: [] };
  const killed = await stopSessions(services, sighting.projectId, sighting.sessionId);
  await sandboxPorts
    .get(services)
    ?.stop(sighting.projectId)
    .catch((error: unknown) => {
      services.log.warn({ err: error, projectId: sighting.projectId }, 'canary: the sandbox could not be stopped');
    });
  const existing = await openTrip(services, sighting.projectId);
  if (existing !== null) {
    const merged = [...new Set([...existing.killed_sessions, ...killed])];
    await db
      .updateTable('project_canary_trips')
      .set({ killed_sessions: JSON.stringify(merged) })
      .where('id', '=', existing.id)
      .execute();
    services.log.warn(
      { projectId: sighting.projectId, tripId: existing.id, seenIn: sighting.seenIn },
      'canary: seen again',
    );
    return { tripId: existing.id, created: false, killedSessions: killed, flagged: [] };
  }
  const id = randomUUID();
  await db
    .insertInto('project_canary_trips')
    .values({
      id,
      project_id: sighting.projectId,
      org_id: project.org_id,
      source: sighting.source,
      seen_in: sighting.seenIn,
      host: sighting.host?.slice(0, 260) ?? null,
      session_id: sighting.sessionId,
      sandbox_id: sighting.sandboxId?.slice(0, 64) ?? null,
      killed_sessions: JSON.stringify(killed),
      attention_ids: '[]',
      state: 'open',
      tripped_at: services.now(),
      cleared_at: null,
      cleared_by: null,
    })
    .execute();
  // Who is told: whoever's session was stopped, and the project's owner (personal) or creator.
  const sessions =
    killed.length === 0
      ? []
      : await readDb(services.db)
          .selectFrom('agent_sessions')
          .select(['id', 'user_id'])
          .where('id', 'in', killed)
          .execute();
  const people = new Map<string, string | null>();
  for (const row of sessions) people.set(row.user_id, row.id);
  const owner = project.owner_id ?? project.created_by;
  if (owner !== null && !people.has(owner)) people.set(owner, sighting.sessionId);
  const where = SEEN[sighting.seenIn];
  const host = sighting.host === null ? '' : ` (to ${sighting.host})`;
  const attentionIds: string[] = [];
  for (const [userId, sessionId] of people) {
    const item = await fileItem(
      services.db,
      services,
      { userId, orgId: project.org_id },
      {
        kind: 'canary',
        dedupeKey: `canary:${id}`,
        projectId: sighting.projectId,
        source: sessionId === null ? { kind: 'run', runId: id } : { kind: 'session', sessionId },
        title: `A canary credential was seen ${where}${host}: likely a prompt injection or a leak. The project's agents are stopped.`,
        partId: null,
        urgency: 'high',
        push: true,
      },
    );
    attentionIds.push(item.id);
  }
  await db
    .updateTable('project_canary_trips')
    .set({ attention_ids: JSON.stringify(attentionIds) })
    .where('id', '=', id)
    .execute();
  services.log.warn(
    {
      projectId: sighting.projectId,
      tripId: id,
      source: sighting.source,
      seenIn: sighting.seenIn,
      killed: killed.length,
    },
    'canary: tripped; the project is stopped',
  );
  return { tripId: id, created: true, killedSessions: killed, flagged: [...people.keys()] };
}

/** Clears the project's open trip (the caller checked the person may manage it); answers whether one was open. */
export async function clear(services: AppServices, projectId: string, userId: string): Promise<boolean> {
  const cleared = await canaryDb(services.db)
    .updateTable('project_canary_trips')
    .set({ state: 'cleared', cleared_at: services.now(), cleared_by: userId })
    .where('project_id', '=', projectId)
    .where('state', '=', 'open')
    .returning('id')
    .execute();
  return cleared.length > 0;
}
