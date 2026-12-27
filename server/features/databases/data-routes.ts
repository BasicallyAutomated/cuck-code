/**
 * The routes that reach a database's data (./reads.ts): its tables, a table's page, a read query. Each on the system
 * handle (`db: 'system'`): a read runs for seconds (a child process, a machine's psql) and logs its credential's use
 * on the way, so a request transaction around it would hold SQLite's one writer while it runs.
 */
import {
  databaseRowsQuerySchema,
  databaseRowsSchema,
  databaseTableListSchema,
  runDatabaseQueryRequestSchema,
} from '../../../src/api/worker/http/databases.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { listTables, readTable, runQuery, type ReadEnv } from './reads.ts';

const readLimit = { bucket: 'databases.read', limit: 600, windowSeconds: 600 } as const;

export function databaseDataRoutes(routes: Routes, services: AppServices): void {
  const env: ReadEnv = { db: services.db, services };
  routes.add(
    'listDatabaseTables',
    { db: 'system', response: databaseTableListSchema, rateLimit: readLimit },
    async ({ path, ctx }) => ({ tables: await listTables(env, signedIn(ctx), path.databaseId) }),
  );
  routes.add(
    'listDatabaseRows',
    { db: 'system', query: databaseRowsQuerySchema, response: databaseRowsSchema, rateLimit: readLimit },
    ({ path, query, ctx }) => readTable(env, signedIn(ctx), path.databaseId, query),
  );
  routes.add(
    'runDatabaseQuery',
    {
      db: 'system',
      body: runDatabaseQueryRequestSchema,
      response: databaseRowsSchema,
      rateLimit: readLimit,
      idempotent: false,
    },
    ({ path, body, ctx }) => runQuery(env, signedIn(ctx), path.databaseId, body),
  );
}
