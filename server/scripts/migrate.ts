/**
 * `pnpm server:migrate`: applies pending migrations (core, then each module in LOCAL_MODULES order) and exits.
 * Use it before an engine starts with MIGRATE_ON_START=false. Configuration: DATABASE_URL (`sqlite:<file>`).
 */
import { migrationSources } from '../core/app.ts';
import { ConfigError, databaseTarget, loadConfig } from '../core/config.ts';
import { createDb } from '../core/db/port.ts';
import { LOCAL_MODULES } from '../features/index.ts';

try {
  const config = loadConfig();
  const database = createDb(databaseTarget(config));
  try {
    const report = await database.migrate(migrationSources(LOCAL_MODULES), (line) => {
      process.stdout.write(`${line}\n`);
    });
    process.stdout.write(
      report.applied.length === 0
        ? 'migrations: up to date\n'
        : `migrations: ${String(report.applied.length)} applied\n`,
    );
    for (const name of report.orphaned) process.stdout.write(`migrations: ${name} belongs to a module that is gone\n`);
  } finally {
    await database.close();
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(error instanceof ConfigError ? 78 : 1);
}
