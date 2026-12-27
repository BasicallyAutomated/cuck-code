/** The areas endpoints (src/api/contract/areas.ts), registered by the code projects module (../projects-module.ts). */
import {
  addProjectAreaRequestSchema,
  demoteProjectAreaResultSchema,
  projectAreaListSchema,
  projectAreaSchema,
  promoteProjectAreaRequestSchema,
  promoteProjectAreaResultSchema,
  updateProjectAreaRequestSchema,
} from '../../../../src/api/worker/http/areas.ts';
import { signedIn } from '../../../core/http/routes.ts';
import type { Routes } from '../../../core/http/routes.ts';
import type { AppServices } from '../../../core/module.ts';
import { addArea, demoteArea, detectAgain, listAreas, promoteArea, updateArea } from './service.ts';

export function registerAreaRoutes(routes: Routes, services: AppServices): void {
  routes.add('listCodeProjectAreas', { response: projectAreaListSchema }, async ({ path, ctx }) =>
    listAreas(ctx.db, services, signedIn(ctx), path.projectId),
  );
  routes.add('detectCodeProjectAreas', { response: projectAreaListSchema }, async ({ path, ctx }) =>
    detectAgain(ctx.db, services, signedIn(ctx), path.projectId),
  );
  routes.add(
    'addCodeProjectArea',
    { body: addProjectAreaRequestSchema, response: projectAreaSchema },
    async ({ path, body, ctx }) => addArea(ctx.db, services, signedIn(ctx), path.projectId, body),
  );
  routes.add(
    'updateCodeProjectArea',
    { body: updateProjectAreaRequestSchema, response: projectAreaSchema },
    async ({ path, body, ctx }) => updateArea(ctx.db, services, signedIn(ctx), path.projectId, path.areaId, body),
  );
  routes.add(
    'promoteCodeProjectArea',
    { body: promoteProjectAreaRequestSchema, response: promoteProjectAreaResultSchema },
    async ({ path, body, ctx }) => promoteArea(ctx.db, services, signedIn(ctx), path.projectId, path.areaId, body),
  );
  routes.add('demoteCodeProjectArea', { response: demoteProjectAreaResultSchema }, async ({ path, ctx }) =>
    demoteArea(ctx.db, services, signedIn(ctx), path.projectId, path.areaId),
  );
}
