/**
 * Test support (L.8): a migrated SQLite database of the test file's own, for the fleet and machines suites that drive
 * the services directly (migrated with the engine's modules). Nothing in the server imports it.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrationSources } from '../../../core/app.ts';
import { createDb, type DbHandle } from '../../../core/db/port.ts';
import { LOCAL_MODULES } from '../../index.ts';

export interface TestDatabase {
  readonly db: DbHandle['db'];
  close(): Promise<void>;
}

export async function testDatabase(): Promise<TestDatabase> {
  const dir = await mkdtemp(join(tmpdir(), 'fleet-test-sqlite-'));
  const handle = createDb({ url: join(dir, 'local.db') });
  await handle.migrate(migrationSources(LOCAL_MODULES));
  return {
    db: handle.db,
    async close() {
      await handle.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
