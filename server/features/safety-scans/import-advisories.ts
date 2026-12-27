/**
 * Fills the offline advisory database (A4b.8) from a folder of OSV JSON files (an unpacked osv.dev `npm/all.zip`, or
 * the GitHub Advisory Database's `advisories/` tree): `node server/features/safety-scans/import-advisories.ts <dir>`.
 * It replaces what was imported before and records when. DATABASE_URL names the database (`sqlite:<file>`).
 */
import path from 'node:path';
import { databaseTarget, loadConfig } from '../../core/config.ts';
import { createDb } from '../../core/db/port.ts';
import { importOsvDir } from './advisories.ts';

const dir = process.argv[2];
if (dir === undefined) {
  process.stderr.write('usage: import-advisories.ts <dir of OSV json files>\n');
  process.exit(2);
}
const config = loadConfig();
const database = createDb(databaseTarget(config));
try {
  const count = await importOsvDir(database.db, path.resolve(dir), new Date());
  process.stdout.write(`imported ${String(count)} advisories\n`);
} finally {
  await database.close();
}
