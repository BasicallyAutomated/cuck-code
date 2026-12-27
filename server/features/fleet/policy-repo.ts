/**
 * fleet_machine_policy and fleet_change_rules (./migrations/0003_fleet_policy.sql), in the system scope like ./repo.ts.
 * Read back through the same validators as a write: a hand-edited row that no longer makes sense reads as "no policy"
 * (tags empty, rules default), never as half of one.
 */
import type { Kysely } from 'kysely';
import { ruleProblem, type ChangeRule } from './change-rules.ts';
import { DEFAULT_IDLE_POLICY, idlePolicyProblem } from './idle-policy.ts';
import { newPolicyState, type MachinePolicy, type PolicyState } from './policy.ts';
import { normalizeTags } from './tags.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type FleetPolicyTables = {
  fleet_machine_policy: {
    machine_id: string;
    tags: string;
    idle_only: boolean;
    min_idle_seconds: number;
    /** A3.26, migration 0004: the declared features, a JSON array of words. */
    features: string;
    updated_at: Date;
    updated_by: string | null;
  };
  fleet_change_rules: { id: string; rules: string; updated_at: Date; updated_by: string | null };
};

export type FleetPolicyDb = Kysely<FleetPolicyTables>;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The stored policy of every machine, and the rules (the defaults when none are stored or they no longer parse). */
export async function loadPolicy(db: FleetPolicyDb): Promise<PolicyState> {
  const state = newPolicyState();
  const machines = new Map<string, MachinePolicy>();
  for (const row of await db.selectFrom('fleet_machine_policy').selectAll().execute()) {
    const raw = parseJson(row.tags);
    const tags = Array.isArray(raw)
      ? normalizeTags(raw.filter((entry): entry is string => typeof entry === 'string'))
      : null;
    const idle = { idleOnly: row.idle_only, minIdleSeconds: row.min_idle_seconds };
    const rawFeatures = parseJson(row.features);
    const features = Array.isArray(rawFeatures)
      ? normalizeTags(rawFeatures.filter((entry): entry is string => typeof entry === 'string'))
      : null;
    machines.set(row.machine_id, {
      tags: tags ?? [],
      features: features ?? [],
      idle: idlePolicyProblem(idle) === null ? idle : DEFAULT_IDLE_POLICY,
    });
  }
  const stored = await db.selectFrom('fleet_change_rules').select('rules').where('id', '=', 'rules').executeTakeFirst();
  const parsed = stored === undefined ? null : (parseJson(stored.rules) as readonly ChangeRule[] | null);
  const rules = Array.isArray(parsed) && ruleProblem(parsed) === null ? parsed : state.rules;
  return { ...state, machines, rules };
}

export async function saveMachinePolicy(
  db: FleetPolicyDb,
  machineId: string,
  policy: MachinePolicy,
  by: string | null,
): Promise<void> {
  const values = {
    machine_id: machineId,
    tags: JSON.stringify(policy.tags),
    idle_only: policy.idle.idleOnly,
    min_idle_seconds: policy.idle.minIdleSeconds,
    features: JSON.stringify(policy.features ?? []),
    updated_by: by,
    updated_at: new Date(),
  };
  await db
    .insertInto('fleet_machine_policy')
    .values(values)
    .onConflict((conflict) => conflict.column('machine_id').doUpdateSet(values))
    .execute();
}

export async function saveRules(db: FleetPolicyDb, rules: readonly ChangeRule[], by: string | null): Promise<void> {
  const values = { id: 'rules', rules: JSON.stringify(rules), updated_by: by, updated_at: new Date() };
  await db
    .insertInto('fleet_change_rules')
    .values(values)
    .onConflict((conflict) => conflict.column('id').doUpdateSet(values))
    .execute();
}
