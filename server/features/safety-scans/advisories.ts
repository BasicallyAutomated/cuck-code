/**
 * The offline advisory database (A4b.8): advisories imported from OSV files (one JSON per advisory, the format the
 * GitHub Advisory Database and osv.dev publish) into `safety_advisories`, and the match of a locked package against
 * them. No network: the scan reads only the table. An empty table means no advisory can be found, and every scan
 * says when the database was last imported (`advisory_db_at`), so "no findings" is never read as "checked".
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Kysely } from 'kysely';
import type { AdvisorySeverity } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { safetyDb, type SafetyTables } from './repo.ts';

export interface AdvisoryRange {
  readonly introduced: string;
  readonly fixed: string | null;
  readonly lastAffected: string | null;
}

type AdvisoryRow = SafetyTables['safety_advisories'];

/** -1, 0 or 1. Semver: numeric parts first, then a pre-release sorts before its release. */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const [core = '', pre = ''] = v.replace(/^v/, '').split('+')[0]?.split(/-(.*)/s) ?? [];
    return { nums: core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length, 3); i += 1) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === '') return 1;
  if (y.pre === '') return -1;
  return x.pre < y.pre ? -1 : 1;
}

/** Whether `version` is affected by an advisory with these ranges and exact versions. */
export function affects(ranges: readonly AdvisoryRange[], versions: readonly string[], version: string): boolean {
  if (versions.includes(version)) return true;
  return ranges.some((range) => {
    if (range.introduced !== '0' && compareVersions(version, range.introduced) < 0) return false;
    if (range.fixed !== null) return compareVersions(version, range.fixed) < 0;
    if (range.lastAffected !== null) return compareVersions(version, range.lastAffected) <= 0;
    return true;
  });
}

const SEVERITY: Readonly<Record<string, AdvisorySeverity>> = {
  LOW: 'low',
  MODERATE: 'moderate',
  MEDIUM: 'moderate',
  HIGH: 'high',
  CRITICAL: 'critical',
};

interface OsvAffected {
  readonly package?: { readonly ecosystem?: string; readonly name?: string };
  readonly ranges?: readonly { readonly type?: string; readonly events?: readonly Record<string, string>[] }[];
  readonly versions?: readonly string[];
}

/** The rows one OSV advisory becomes (npm packages only); [] for anything else. */
export function rowsOfOsv(doc: unknown): AdvisoryRow[] {
  const osv = doc as {
    readonly id?: string;
    readonly summary?: string;
    readonly database_specific?: { readonly severity?: string };
    readonly affected?: readonly OsvAffected[];
  };
  if (typeof osv.id !== 'string') return [];
  const severity = SEVERITY[(osv.database_specific?.severity ?? 'MODERATE').toUpperCase()] ?? 'moderate';
  const rows: AdvisoryRow[] = [];
  for (const affected of osv.affected ?? []) {
    if (affected.package?.ecosystem !== 'npm' || typeof affected.package.name !== 'string') continue;
    const ranges: AdvisoryRange[] = [];
    for (const range of affected.ranges ?? []) {
      if (range.type !== 'SEMVER' && range.type !== 'ECOSYSTEM') continue;
      let open: string | null = null;
      for (const event of range.events ?? []) {
        if (event['introduced'] !== undefined) open = event['introduced'];
        const fixed = event['fixed'] ?? null;
        const last = event['last_affected'] ?? null;
        if (open !== null && (fixed !== null || last !== null)) {
          ranges.push({ introduced: open, fixed, lastAffected: last });
          open = null;
        }
      }
      if (open !== null) ranges.push({ introduced: open, fixed: null, lastAffected: null });
    }
    rows.push({
      ecosystem: 'npm',
      package: affected.package.name,
      id: osv.id,
      severity,
      summary: (osv.summary ?? '').slice(0, 300),
      ranges: JSON.stringify(ranges),
      versions: JSON.stringify(affected.versions ?? []),
    });
  }
  return rows;
}

/** Imports every `*.json` OSV file under `dir` (replacing the database), and records when. Answers how many rows. */
export async function importOsvDir(db: Kysely<CoreTables>, dir: string, now: Date): Promise<number> {
  const rows: AdvisoryRow[] = [];
  const queue = [dir];
  while (queue.length > 0) {
    const current = queue.pop() ?? dir;
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) queue.push(full);
      else if (entry.isFile() && entry.name.endsWith('.json')) {
        try {
          rows.push(...rowsOfOsv(JSON.parse(await readFile(full, 'utf8'))));
        } catch {
          // A file that is not an advisory is skipped.
        }
      }
    }
  }
  await safetyDb(db)
    .transaction()
    .execute(async (trx) => {
      await trx.deleteFrom('safety_advisories').execute();
      for (let i = 0; i < rows.length; i += 500) {
        await trx
          .insertInto('safety_advisories')
          .values(rows.slice(i, i + 500))
          .onConflict((oc) => oc.columns(['ecosystem', 'package', 'id']).doNothing())
          .execute();
      }
      await trx
        .insertInto('safety_advisory_db')
        .values({ id: 1, imported_at: now, advisories: rows.length })
        .onConflict((oc) => oc.column('id').doUpdateSet({ imported_at: now, advisories: rows.length }))
        .execute();
    });
  return rows.length;
}

/** The advisories for `names` (npm), grouped by package, and when the database was imported (null: never). */
export async function advisoriesFor(
  db: Kysely<CoreTables>,
  names: readonly string[],
): Promise<{ readonly byPackage: ReadonlyMap<string, readonly AdvisoryRow[]>; readonly importedAt: Date | null }> {
  const s = safetyDb(db);
  const meta = await s.selectFrom('safety_advisory_db').select('imported_at').where('id', '=', 1).executeTakeFirst();
  const byPackage = new Map<string, AdvisoryRow[]>();
  const unique = [...new Set(names)];
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500);
    if (chunk.length === 0) continue;
    const rows = await s
      .selectFrom('safety_advisories')
      .selectAll()
      .where('ecosystem', '=', 'npm')
      .where('package', 'in', chunk)
      .execute();
    for (const row of rows) byPackage.set(row.package, [...(byPackage.get(row.package) ?? []), row]);
  }
  return { byPackage, importedAt: meta?.imported_at ?? null };
}
