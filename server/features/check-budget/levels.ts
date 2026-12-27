/**
 * The levels a check budget resolves from (A2b.16): a project's row, a session's and a workflow's, each a preset
 * and/or single switches, read inside the request's (or a host's) tenant transaction. `resolveCheckBudget` (the pure
 * resolver in packages/agent-runtime/src/checks) decides: workflow over session over project over the default.
 */
import {
  CHECK_KINDS,
  isCheckKind,
  resolveCheckBudget,
  type CheckBudgetLevel,
  type CheckBudgetLevels,
  type CheckKind,
  type CheckPreset,
  type CheckScope,
  type CheckSwitch,
  type ResolvedCheckBudget,
} from '@cuckcode/agent-runtime/checks';
import type { Kysely } from 'kysely';
import type { CheckBudgetLevelView } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { checkBudgetDb, type LevelRow } from './repo.ts';

export interface LevelKeys {
  readonly orgId: string;
  readonly projectId: string;
  readonly sessionId: string | null;
  readonly workflowId: string | null;
}

export interface LoadedLevels {
  readonly levels: CheckBudgetLevels;
  readonly rows: {
    readonly project: LevelRow | null;
    readonly session: LevelRow | null;
    readonly workflow: LevelRow | null;
  };
}

const SWITCHES: readonly CheckSwitch[] = ['on', 'off', 'auto'];

/** A stored switches object, keeping only known kinds and values (a hand-edited row never widens anything). */
export function cleanSwitches(raw: unknown): Partial<Record<CheckKind, CheckSwitch>> {
  const out: Partial<Record<CheckKind, CheckSwitch>> = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (isCheckKind(key) && typeof value === 'string' && (SWITCHES as readonly string[]).includes(value))
      out[key] = value as CheckSwitch;
  }
  return out;
}

const levelOf = (row: LevelRow | null): CheckBudgetLevel | null =>
  row === null ? null : { preset: row.preset, switches: cleanSwitches(row.switches) };

export async function loadLevels(db: Kysely<CoreTables>, keys: LevelKeys): Promise<LoadedLevels> {
  const want: [CheckScope, string][] = [['project', keys.projectId]];
  if (keys.sessionId !== null) want.push(['session', keys.sessionId]);
  if (keys.workflowId !== null) want.push(['workflow', keys.workflowId]);
  const rows = await checkBudgetDb(db)
    .selectFrom('check_budget_levels')
    .selectAll()
    .where('org_id', '=', keys.orgId)
    .where('project_id', '=', keys.projectId)
    .where((eb) => eb.or(want.map(([scope, id]) => eb.and([eb('scope', '=', scope), eb('scope_id', '=', id)]))))
    .execute();
  const find = (scope: CheckScope): LevelRow | null => rows.find((row) => row.scope === scope) ?? null;
  const project = find('project');
  const session = find('session');
  const workflow = find('workflow');
  return {
    levels: { project: levelOf(project), session: levelOf(session), workflow: levelOf(workflow) },
    rows: { project, session, workflow },
  };
}

export async function resolvedFor(db: Kysely<CoreTables>, keys: LevelKeys): Promise<ResolvedCheckBudget> {
  return resolveCheckBudget((await loadLevels(db, keys)).levels);
}

export function levelView(row: LevelRow | null): CheckBudgetLevelView | null {
  if (row === null) return null;
  return {
    scope: row.scope,
    scopeId: row.scope_id,
    preset: row.preset,
    switches: cleanSwitches(row.switches),
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function writeLevel(
  db: Kysely<CoreTables>,
  keys: { readonly orgId: string; readonly projectId: string; readonly scope: CheckScope; readonly scopeId: string },
  level: { readonly preset: CheckPreset | null; readonly switches: Partial<Readonly<Record<CheckKind, CheckSwitch>>> },
  userId: string,
  now: Date,
): Promise<void> {
  const switches = JSON.stringify(cleanSwitches(level.switches));
  await checkBudgetDb(db)
    .insertInto('check_budget_levels')
    .values({
      org_id: keys.orgId,
      project_id: keys.projectId,
      scope: keys.scope,
      scope_id: keys.scopeId,
      preset: level.preset,
      switches,
      updated_by: userId,
      updated_at: now,
    })
    .onConflict((conflict) =>
      conflict
        .columns(['org_id', 'scope', 'scope_id'])
        .doUpdateSet({ preset: level.preset, switches, updated_by: userId, updated_at: now }),
    )
    .execute();
}

export const switchViews = (budget: ResolvedCheckBudget) =>
  CHECK_KINDS.map((kind) => ({ kind, value: budget.switches[kind], from: budget.from[kind] }));
