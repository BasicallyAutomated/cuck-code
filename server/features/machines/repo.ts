/**
 * The machines module's tables (./migrations/0001_machines.sql), in the system scope: server-wide data behind the
 * module's own checks (owner, server admin, rules). Every write that changes who may do what also appends a
 * `machine_events` row in the same statement batch.
 */
import type { Generated, Kysely, Selectable } from 'kysely';
import type { WorkerSelfReport } from '../../../packages/tool-host/src/wire/worker-auth.ts';
import type { EnforcementReport } from '../../../packages/tool-host/src/protocol/tools.ts';
import { MACHINE_LEVELS, type EffectiveLevel, type MachineLevel, type MachineRule, type RuleSubject } from './rules.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type MachinesTables = {
  machine_pairing_codes: {
    code_hash: string;
    owner_id: string;
    created_at: Date;
    expires_at: Date;
    used_at: Date | null;
    machine_id: string | null;
    /** Hub-linked workers (./migrations/0010): the AutoHUB agent a hub-minted code is bound to; null for any other code. */
    autohub_device_id: Generated<string | null>;
    /** The link of the hub that minted it (./migrations/0014; accounts phase 4b), beside `autohub_device_id`. */
    autohub_link_id: Generated<string | null>;
    /** The name the machine gets when it pairs with a hub-minted code (the agent's hostname). */
    machine_name: Generated<string | null>;
    /** Why a pairing with this code was refused (the agent's `refused` state); never the code. */
    refused_reason: Generated<string | null>;
  };
  machines: {
    id: string;
    owner_id: string;
    name: string;
    public_key: string | null;
    os: string;
    arch: string;
    tool_host_version: string;
    protocol: string;
    tools: string;
    sandboxes: boolean;
    gpu: boolean;
    enforcement: string | null;
    fingerprint: string;
    is_hub_host: boolean;
    worker_enabled: boolean;
    /** Local mode's ceiling (./migrations/0004): none, sandbox (the default), direct or full. */
    ceiling: Generated<string>;
    /** JSON MachineCommandRules (./migrations/0018): the built-in deny patterns lifted on it, and its own. */
    command_rules: Generated<string>;
    paired_at: Date;
    connected_at: Date | null;
    last_seen_at: Date;
    revoked_at: Date | null;
    /** How it was paired: `code`, `hub` (a built-in worker) or `lease` (L.20) (./migrations/0010). */
    paired_via: Generated<string>;
    /** The AutoHUB agent a built-in worker is; unique with its hub's link (./migrations/0010, 0014). */
    autohub_device_id: Generated<string | null>;
    /** The link of the hub whose agent it is (./migrations/0014; accounts phase 4b). */
    autohub_link_id: Generated<string | null>;
  };
  /** A built-in worker's server-kept local-input sources (./migrations/0010, src/api/contract/worktrees.ts). */
  machine_input_sources: {
    machine_id: string;
    project_id: string;
    root: string | null;
    /** JSON: declared input path → folder on the device. */
    paths: Generated<string>;
    read_only: Generated<boolean>;
    updated_by: string | null;
    updated_at: Generated<Date>;
  };
  machine_rules: {
    id: string;
    machine_id: string;
    subject_kind: string;
    subject_id: string | null;
    effect: string;
    level: string;
    created_by: string | null;
    created_at: Date;
  };
  machine_leases: {
    id: string;
    machine_id: string;
    user_id: string;
    level: string;
    session_id: string | null;
    purpose: string;
    root: string;
    started_at: Date;
    ended_at: Date | null;
    end_reason: string | null;
    ended_by: string | null;
    /** The holder's last sign of life (./migrations/0002, ./leases.ts). */
    heartbeat_at: Generated<Date | null>;
  };
  machine_tool_audit: {
    id: Generated<string>;
    lease_id: string;
    at: Generated<Date>;
    tool: string;
    target: string | null;
    ok: boolean | null;
  };
  machine_events: {
    id: Generated<string>;
    machine_id: string;
    at: Generated<Date>;
    actor_id: string | null;
    action: string;
    details: string;
  };
  /** L.20: the AutoHUB agents offered to this app (./migrations/0005, ./hub-agents.ts). */
  /** Machines as devices (./migrations/0011, ./devices.ts): the computer, its kind, host, role and hardware. */
  machine_devices: {
    id: string;
    owner_id: string;
    name: string;
    kind: Generated<string>;
    runs_on: Generated<string | null>;
    guest_id: Generated<string | null>;
    role: Generated<string | null>;
    /** MachineHardware as JSON; null: unknown. */
    hardware: Generated<string | null>;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
  };
  /** Which device each connection (`machines` row) is (./migrations/0011). */
  machine_device_routes: {
    machine_id: string;
    device_id: string;
    position: Generated<number>;
    pinned: Generated<boolean>;
  };
  machine_hub_agents: {
    /** The hub link that offers the agent (0013; 'link': the first hub, and every row made before it). */
    link_id: string;
    agent_id: string;
    machine_id: string;
    merged: boolean;
    own_host: boolean;
    max_level: string;
    routes: string;
    online: boolean;
    notes: string;
    offered_at: Date;
    /** L.20: where AutoHUB keeps the agent (its `businessId`); null until a hub says (0006). */
    business_id: string | null;
  };
  /** Which machine each agent of a hub (by its address) was made as (./migrations/0017, ./hub-agents.ts). */
  hub_agent_history: { hub_url: string; agent_id: string; machine_id: string };
  /** Only to read a link's hub address (the app-link module's table; ./hub-agents.ts). */
  app_links: { id: string; hub_url: string };
  /** The hubs that stopped their own workers (./migrations/0015, ./hub-workers.ts › stopLink). */
  machine_hub_worker_stops: {
    link_id: string;
    stopped_at: Date;
  };
  /** SSH machines (./migrations/0007, ./ssh/): the sidecar of their `machines` row. */
  machine_ssh: {
    machine_id: string;
    host: string;
    port: number;
    username: string;
    auth_kind: string;
    credential_sealed: string | null;
    public_key: string | null;
    host_key_type: string;
    host_key_blob: string;
    host_key_fingerprint: string;
    folder: string;
    last_probe_at: Date | null;
    last_probe_ok: boolean | null;
    last_problem: string | null;
    presented_fingerprint: string | null;
    created_at: Date;
    /** The key replaced last, while its line may still be in authorized_keys (0012; null: none). */
    replaced_public_key: string | null;
  };
  org_members: { org_id: string; user_id: string };
  /** Who holds which machine (./migrations/0016, ./assignments.ts; accounts phase 5). */
  machine_assignments: {
    machine_id: string;
    user_id: string;
    origin: string;
    assigned_by: string | null;
    assigned_at: Date;
  };
  /** Only to check a person exists before a machine is assigned to them (./assignments.ts). */
  users: { id: string };
};

export type MachinesDb = Kysely<MachinesTables>;

export interface MachineRecord {
  readonly id: string;
  readonly ownerId: string;
  readonly name: string;
  readonly publicKey: string | null;
  readonly os: string;
  readonly arch: string;
  readonly toolHostVersion: string;
  readonly protocol: string;
  readonly tools: readonly string[];
  readonly sandboxes: boolean;
  readonly gpu: boolean;
  readonly enforcement: EnforcementReport | null;
  readonly fingerprint: string;
  readonly isHubHost: boolean;
  readonly workerEnabled: boolean;
  /** Local mode's ceiling (server mode keeps its rules and never reads it). */
  readonly ceiling: EffectiveLevel;
  /** Its own command rules (./service.ts › setCommandRules): every command on it over SSH gets them. */
  readonly commandRules: MachineCommandRules;
  readonly connectedAt: Date | null;
  readonly lastSeenAt: Date;
  readonly revokedAt: Date | null;
  /** How it was paired (./migrations/0010): a person's code, a hub-minted code (a built-in worker) or an L.20 lease. */
  readonly pairedVia: MachinePairedVia;
  /** The AutoHUB agent a built-in worker is (null for any other machine). */
  readonly autohubDeviceId: string | null;
  /** The link of the hub whose agent it is (null for any other machine). */
  readonly autohubLinkId: string | null;
}

/** A machine's own command rules: the built-in deny patterns its owner turned off on it, and its own deny patterns. */
export interface MachineCommandRules {
  readonly lifted: readonly string[];
  readonly deny: readonly string[];
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [];

/** Stored command rules; anything unreadable reads as none (the built-in list holds). */
export function commandRulesOf(value: string | null | undefined): MachineCommandRules {
  try {
    const parsed = json<{ lifted?: unknown; deny?: unknown } | null>(value, null);
    return { lifted: strings(parsed?.lifted), deny: strings(parsed?.deny) };
  } catch {
    return { lifted: [], deny: [] };
  }
}

/** How a machine was paired (src/api/contract/machines.ts › MachinePairedVia). */
export type MachinePairedVia = 'code' | 'hub' | 'lease';
const pairedViaOf = (value: string): MachinePairedVia => (value === 'hub' || value === 'lease' ? value : 'code');

export interface LeaseRecord {
  readonly id: string;
  readonly machineId: string;
  readonly userId: string;
  readonly level: MachineLevel;
  readonly sessionId: string | null;
  readonly purpose: string;
  readonly root: string;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
  readonly endReason: string | null;
}

const json = <T>(value: unknown, fallback: T): T =>
  value === null || value === undefined ? fallback : ((typeof value === 'string' ? JSON.parse(value) : value) as T);

/** A stored ceiling; anything unknown reads as none (the check constraint keeps that from happening). */
export const ceilingOf = (value: string): EffectiveLevel =>
  (MACHINE_LEVELS as readonly string[]).includes(value) ? (value as MachineLevel) : 'none';

export const toMachine = (row: Selectable<MachinesTables['machines']>): MachineRecord => ({
  id: row.id,
  ownerId: row.owner_id,
  name: row.name,
  publicKey: row.public_key,
  os: row.os,
  arch: row.arch,
  toolHostVersion: row.tool_host_version,
  protocol: row.protocol,
  tools: json<string[]>(row.tools, []),
  sandboxes: row.sandboxes,
  gpu: row.gpu,
  enforcement: json<EnforcementReport | null>(row.enforcement, null),
  fingerprint: row.fingerprint,
  isHubHost: row.is_hub_host,
  workerEnabled: row.worker_enabled,
  ceiling: ceilingOf(row.ceiling),
  commandRules: commandRulesOf(row.command_rules),
  connectedAt: row.connected_at,
  lastSeenAt: row.last_seen_at,
  revokedAt: row.revoked_at,
  pairedVia: pairedViaOf(row.paired_via),
  autohubDeviceId: row.autohub_device_id,
  autohubLinkId: row.autohub_link_id,
});

export const toLease = (row: Selectable<MachinesTables['machine_leases']>): LeaseRecord => ({
  id: row.id,
  machineId: row.machine_id,
  userId: row.user_id,
  level: row.level as MachineLevel,
  sessionId: row.session_id,
  purpose: row.purpose,
  root: row.root,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  endReason: row.end_reason,
});

const toSubject = (kind: string, id: string | null): RuleSubject =>
  kind === 'everyone' || id === null ? { kind: 'everyone' } : { kind: kind === 'org' ? 'org' : 'user', id };

export const toRule = (row: MachinesTables['machine_rules']): MachineRule => ({
  id: row.id,
  subject: toSubject(row.subject_kind, row.subject_id),
  effect: row.effect === 'deny' ? 'deny' : 'grant',
  level: row.level as MachineLevel,
});

export async function getMachine(db: MachinesDb, id: string): Promise<MachineRecord | null> {
  const row = await db.selectFrom('machines').selectAll().where('id', '=', id).executeTakeFirst();
  return row === undefined ? null : toMachine(row);
}

export async function listMachineRows(db: MachinesDb): Promise<readonly MachineRecord[]> {
  return (await db.selectFrom('machines').selectAll().orderBy('paired_at').orderBy('id').execute()).map(toMachine);
}

export async function rulesOf(db: MachinesDb, machineId: string): Promise<readonly MachineRule[]> {
  return (
    await db.selectFrom('machine_rules').selectAll().where('machine_id', '=', machineId).orderBy('created_at').execute()
  ).map(toRule);
}

export async function orgsOf(db: MachinesDb, userId: string): Promise<readonly string[]> {
  return (await db.selectFrom('org_members').select('org_id').where('user_id', '=', userId).execute()).map(
    (row) => row.org_id,
  );
}

export async function openLeases(db: MachinesDb, machineId?: string): Promise<readonly LeaseRecord[]> {
  let query = db.selectFrom('machine_leases').selectAll().where('ended_at', 'is', null);
  if (machineId !== undefined) query = query.where('machine_id', '=', machineId);
  return (await query.orderBy('started_at').execute()).map(toLease);
}

export async function logEvent(
  db: MachinesDb,
  machineId: string,
  actorId: string | null,
  action: string,
  details: Readonly<Record<string, unknown>> = {},
): Promise<void> {
  await db
    .insertInto('machine_events')
    .values({ machine_id: machineId, actor_id: actorId, action, details: JSON.stringify(details) })
    .execute();
}

/**
 * How a machine's worker last connected, from its newest `machine.connected` event (null: never recorded). Ordered by
 * id, which the (machine_id, id) index serves.
 */
export async function lastConnectedRoute(db: MachinesDb, machineId: string): Promise<'direct' | 'hub' | null> {
  const row = await db
    .selectFrom('machine_events')
    .select('details')
    .where('machine_id', '=', machineId)
    .where('action', '=', 'machine.connected')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (row === undefined) return null;
  let details: unknown = row.details;
  try {
    if (typeof details === 'string') details = JSON.parse(details);
  } catch {
    return null;
  }
  const route = (details as { route?: unknown } | null)?.route;
  return route === 'direct' || route === 'hub' ? route : null;
}

/** The worker's self report, as the machines row stores it. */
export const reportColumns = (report: WorkerSelfReport) => ({
  name: report.name,
  os: report.os,
  arch: report.arch,
  tool_host_version: report.toolHostVersion,
  protocol: report.protocol,
  tools: JSON.stringify(report.tools),
  sandboxes: report.sandboxes,
  gpu: report.gpu,
  enforcement: report.enforcement === null ? null : JSON.stringify(report.enforcement),
  fingerprint: report.fingerprint,
});
