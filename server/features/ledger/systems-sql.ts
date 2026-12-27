/**
 * The spend systems' rule (src/api/contract/spend-systems.ts › SPEND_SYSTEM_RULES) as SQL: a `case` over a ledger
 * row's `role`, `feature` and `reported_by`, built from the SAME ordered rule list `systemOf` walks, so a filter in
 * SQL (the ledger list's `system`) and a row read in TypeScript can never name different systems.
 */
import { sql, type RawBuilder } from 'kysely';
import { SPEND_SYSTEM_RULES, type SpendSystemKey, type SpendSystemRule } from '../../../src/api/contract/index.ts';

function inList(column: string, values: readonly string[]): RawBuilder<unknown> {
  return sql`${sql.ref(column)} in (${sql.join(values.map((value) => sql.lit(value)))})`;
}

function conditionOf(rule: SpendSystemRule): RawBuilder<unknown> {
  const parts: RawBuilder<unknown>[] = [];
  if (rule.reportedBy !== undefined) parts.push(inList('reported_by', rule.reportedBy));
  if (rule.features !== undefined) parts.push(inList('feature', rule.features));
  if (rule.roles !== undefined) parts.push(inList('role', rule.roles));
  return parts.length === 0 ? sql`1 = 1` : sql.join(parts, sql` and `);
}

/** `case when … then '<system>' … else 'other' end` over the row's columns (`rules`: a proof passes a mutant). */
export function systemCaseSql(rules: readonly SpendSystemRule[] = SPEND_SYSTEM_RULES): RawBuilder<SpendSystemKey> {
  const branches = rules.map((rule) => sql`when ${conditionOf(rule)} then ${sql.lit(rule.system)}`);
  return sql<SpendSystemKey>`(case ${sql.join(branches, sql` `)} else 'other' end)`;
}
