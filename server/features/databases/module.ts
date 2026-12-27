/**
 * Databases and deployments linked to projects (backlog database-viewer-and-project-db-linking, 2026-12-08):
 * an organisation's databases (SQLite files on this machine, PostgreSQL through a paired machine) and deploy-desk
 * targets, linked many-to-many to its projects, each with notes its projects' chats are told.
 *
 *   ./access.ts       who sees, manages and uses them (the organisation's role permissions)
 *   ./repo.ts         the tables (./migrations/0001_databases.sql); never a secret: a credential is named
 *   ./service.ts      the store: databases, deployments, links, notes
 *   ./routes.ts       the contract (src/api/contract/databases.ts), answered by ./views.ts
 *   ./guard.ts        the read guard: one read statement or nothing
 *   ./reads.ts        browsing and queries, read-only by construction (./sqlite.ts, ./postgres.ts)
 *   ./data-routes.ts  their routes, on the system handle
 *   ./cards.ts        the person-only approval card behind every write; ./changes.ts row changes, ./control.ts a
 *                     deployment's stop or restart; ./card-routes.ts their routes
 *   ./tools.ts        the agent's `databases` folder (../tools/index.ts); ./start-slot.ts what a session is told
 *
 * Removing it: delete this folder, its line in server/features/index.ts (LOCAL_MODULES), its slot in
 * ../sessions/start-context.ts and its tool set in ../tools/index.ts.
 */
import { defineModule } from '../../core/module.ts';
import { databaseCardRoutes } from './card-routes.ts';
import { cancelLeftoverCards, closeCards } from './cards.ts';
import { databaseDataRoutes } from './data-routes.ts';
import { databasesRoutes } from './routes.ts';

export const databasesModule = defineModule({
  id: 'databases',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    databasesRoutes(routes, services);
    databaseDataRoutes(routes, services);
    databaseCardRoutes(routes, services);
  },
  http(app, services) {
    // A card a previous launch left pending would wait on a press nothing here would act on: cancelled.
    app.addHook('onReady', () => cancelLeftoverCards(services));
    app.addHook('preClose', () => closeCards(services));
  },
});
