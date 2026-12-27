/**
 * `node server/scripts/chat-import.ts [--migrate] [--apply]`: the Chat tab's conversations brought into sessions (one
 * chat, step 14e; ../features/sessions/chat-import.ts). Configuration: DATABASE_URL (`sqlite:<file>`), as the engine.
 *
 *  - Without `--apply` it is a DRY RUN: it reads only, and prints what each conversation would become (its session,
 *    the turns made and placed, the versions kept off the branch on show, attachments, ratings, parts not carried).
 *  - `--migrate` applies pending migrations first (the import needs migrations 0030-0033). Run the dry run on a COPY of
 *    the live database (a consistent online copy: `DbHandle.backup`, never a plain file copy), then `--apply` live
 *    with the engine stopped. Rerunnable: a conversation imported already is `unchanged` until it changes.
 */
import { buildApp, migrationSources } from '../core/app.ts';
import { ConfigError, databaseTarget, loadConfig } from '../core/config.ts';
import { createDb } from '../core/db/port.ts';
import { LOCAL_MODULES } from '../features/index.ts';
import { importChats } from '../features/sessions/chat-import.ts';

const args = new Set(process.argv.slice(2));
try {
  const config = loadConfig({ ...process.env, JOBS_ENABLED: 'false', LOG_LEVEL: process.env['LOG_LEVEL'] ?? 'warn' });
  const database = createDb(databaseTarget(config));
  try {
    if (args.has('--migrate')) {
      const migrated = await database.migrate(migrationSources(LOCAL_MODULES));
      process.stdout.write(`migrations: ${String(migrated.applied.length)} applied\n`);
    }
    const built = buildApp({ config, database, modules: LOCAL_MODULES });
    await built.app.ready();
    try {
      const report = await importChats(built.services, { dryRun: !args.has('--apply') });
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } finally {
      await built.app.close();
    }
  } finally {
    await database.close();
  }
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(error instanceof ConfigError ? 78 : 1);
}
