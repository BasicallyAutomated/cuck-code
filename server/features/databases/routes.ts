/**
 * The databases contract's routes (src/api/contract/databases.ts): the store (./service.ts) as the asker may use it,
 * answered with ./views.ts. Browsing, queries, row changes and deployment control are added by their own files.
 */
import {
  createLinkedDatabaseRequestSchema,
  createLinkedDeploymentRequestSchema,
  linkedDatabaseListSchema,
  linkedDatabaseSchema,
  linkedDeploymentListSchema,
  linkedDeploymentSchema,
  projectResourcesSchema,
  updateLinkedDatabaseRequestSchema,
  updateLinkedDeploymentRequestSchema,
} from '../../../src/api/worker/http/databases.ts';
import { nullSchema } from '../../../src/api/worker/schemas.ts';
import { isServerAdmin } from '../../core/auth/principal.ts';
import { signedIn, type HandlerContext, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { checkLink } from './reads.ts';
import type { DatabaseRecord } from './repo.ts';
import * as store from './service.ts';
import { databaseView, deploymentView, deskTargets, targetChoices } from './views.ts';

const writeLimit = { bucket: 'databases.write', limit: 300, windowSeconds: 3600 } as const;

export function databasesRoutes(routes: Routes, services: AppServices): void {
  const envOf = (ctx: HandlerContext): store.StoreEnv => ({ db: ctx.db, services });

  routes.add('listLinkedDatabases', { response: linkedDatabaseListSchema }, async ({ ctx }) => {
    const principal = signedIn(ctx);
    const records = await store.listDatabases(envOf(ctx), principal);
    return { databases: records.map((record) => databaseView(principal, record)) };
  });
  routes.add(
    'createLinkedDatabase',
    { body: createLinkedDatabaseRequestSchema, response: linkedDatabaseSchema, rateLimit: writeLimit },
    async ({ body, ctx }) => {
      const principal = signedIn(ctx);
      // The link check runs on the app's handle (it logs the credential's use while psql runs on the machine).
      const check = (draft: DatabaseRecord) => checkLink({ db: services.db, services }, principal, draft);
      return databaseView(principal, await store.createDatabase(envOf(ctx), principal, body, check));
    },
  );
  routes.add(
    'updateLinkedDatabase',
    { body: updateLinkedDatabaseRequestSchema, response: linkedDatabaseSchema, rateLimit: writeLimit },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      const check = (draft: DatabaseRecord) => checkLink({ db: services.db, services }, principal, draft);
      return databaseView(principal, await store.updateDatabase(envOf(ctx), principal, path.databaseId, body, check));
    },
  );
  routes.add('deleteLinkedDatabase', { response: nullSchema, rateLimit: writeLimit }, async ({ path, ctx }) => {
    await store.deleteDatabase(envOf(ctx), signedIn(ctx), path.databaseId);
    return null;
  });
  for (const [id, linked] of [
    ['linkDatabaseToProject', true],
    ['unlinkDatabaseFromProject', false],
  ] as const) {
    routes.add(id, { response: linkedDatabaseSchema, rateLimit: writeLimit }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      const record = await store.linkDatabase(envOf(ctx), principal, path.databaseId, path.projectId, linked);
      return databaseView(principal, record);
    });
  }

  routes.add('listLinkedDeployments', { response: linkedDeploymentListSchema }, async ({ ctx }) => {
    const principal = signedIn(ctx);
    const records = await store.listDeployments(envOf(ctx), principal);
    const targets = deskTargets(services);
    return {
      deployments: records.map((record) => deploymentView(principal, record, targets)),
      // The desk's targets are this app's admins' to choose from (finding 2): nobody else is shown them.
      targets: isServerAdmin(principal) ? targetChoices(targets, records) : [],
    };
  });
  routes.add(
    'createLinkedDeployment',
    { body: createLinkedDeploymentRequestSchema, response: linkedDeploymentSchema, rateLimit: writeLimit },
    async ({ body, ctx }) => {
      const principal = signedIn(ctx);
      const record = await store.createDeployment(envOf(ctx), principal, body);
      return deploymentView(principal, record, deskTargets(services));
    },
  );
  routes.add(
    'updateLinkedDeployment',
    { body: updateLinkedDeploymentRequestSchema, response: linkedDeploymentSchema, rateLimit: writeLimit },
    async ({ path, body, ctx }) => {
      const principal = signedIn(ctx);
      const record = await store.updateDeployment(envOf(ctx), principal, path.deploymentId, body);
      return deploymentView(principal, record, deskTargets(services));
    },
  );
  routes.add('deleteLinkedDeployment', { response: nullSchema, rateLimit: writeLimit }, async ({ path, ctx }) => {
    await store.deleteDeployment(envOf(ctx), signedIn(ctx), path.deploymentId);
    return null;
  });
  for (const [id, linked] of [
    ['linkDeploymentToProject', true],
    ['unlinkDeploymentFromProject', false],
  ] as const) {
    routes.add(id, { response: linkedDeploymentSchema, rateLimit: writeLimit }, async ({ path, ctx }) => {
      const principal = signedIn(ctx);
      const record = await store.linkDeployment(envOf(ctx), principal, path.deploymentId, path.projectId, linked);
      return deploymentView(principal, record, deskTargets(services));
    });
  }

  routes.add('listProjectResources', { response: projectResourcesSchema }, async ({ path, ctx }) => {
    const principal = signedIn(ctx);
    const found = await store.projectResources(envOf(ctx), principal, path.projectId);
    const targets = deskTargets(services);
    return {
      databases: found.databases.map((record) => databaseView(principal, record)),
      deployments: found.deployments.map((record) => deploymentView(principal, record, targets)),
    };
  });
}
