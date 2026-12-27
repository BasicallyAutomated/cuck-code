/**
 * The site's size budgets (site/budgets.ts) against the built site (site/dist). Runs at the end of
 * `pnpm site:build`; prints one line per budget and exits 1 when any is over.
 *
 * Usage: node site/scripts/check-budgets.ts [--dist <dir>]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { SITE_BUDGETS, type SiteBudget } from '../budgets.ts';

export interface BudgetResult {
  readonly budget: SiteBudget;
  readonly kB: number;
  readonly files: number;
  readonly ok: boolean;
}

function files(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? files(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });
}

export function measureBudgets(dist: string, budgets: readonly SiteBudget[] = SITE_BUDGETS): BudgetResult[] {
  const all = files(dist);
  return budgets.map((budget) => {
    const matching = all.filter((file) => budget.match.test(file));
    const sizes = matching.map((file) => {
      const data = readFileSync(path.join(dist, file));
      return budget.measure === 'gzip' ? gzipSync(data, { level: 9 }).length : data.length;
    });
    const bytes = budget.over === 'total' ? sizes.reduce((sum, size) => sum + size, 0) : Math.max(0, ...sizes);
    const kB = Math.round(bytes / 100) / 10;
    return { budget, kB, files: matching.length, ok: kB <= budget.kB };
  });
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  const { values } = parseArgs({ options: { dist: { type: 'string' } } });
  const dist = path.resolve(values.dist ?? path.join(import.meta.dirname, '..', 'dist'));
  if (!existsSync(dist)) {
    console.error(`site budgets: ${dist} does not exist; run pnpm site:build first`);
    process.exit(1);
  }
  const results = measureBudgets(dist);
  for (const { budget, kB, files: count, ok } of results) {
    const what = `${budget.over === 'largest' ? 'largest of' : 'total of'} ${String(count)} (${budget.measure})`;
    console.log(
      `${ok ? 'ok  ' : 'OVER'} ${budget.label.padEnd(14)} ${String(kB).padStart(7)} / ${String(budget.kB)} kB  ${what}`,
    );
  }
  const over = results.filter((result) => !result.ok);
  if (over.length > 0) {
    console.error(
      `site budgets: ${String(over.length)} over (site/budgets.ts; raise one only with a reason in the commit)`,
    );
    process.exit(1);
  }
}
