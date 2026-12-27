/**
 * The routes that file a card (./cards.ts): a row change (./changes.ts) and a deployment's stop or restart
 * (./control.ts). On the system handle: filing reads the database first (a child process, a machine’s psql), so no
 * request transaction is held open around it.
 */
import {
  controlDeploymentRequestSchema,
  databaseChangeProposalSchema,
  deploymentControlProposalSchema,
  proposeDatabaseChangeRequestSchema,
} from '../../../src/api/worker/http/databases.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { proposeChange } from './changes.ts';
import { controlDeployment } from './control.ts';
import type { ReadEnv } from './reads.ts';

const cardLimit = { bucket: 'databases.cards', limit: 120, windowSeconds: 3600 } as const;

export function databaseCardRoutes(routes: Routes, services: AppServices): void {
  const env: ReadEnv = { db: services.db, services };
  routes.add(
    'proposeDatabaseChange',
    {
      db: 'system',
      body: proposeDatabaseChangeRequestSchema,
      response: databaseChangeProposalSchema,
      rateLimit: cardLimit,
      idempotent: false,
    },
    ({ path, body, ctx }) => proposeChange(env, signedIn(ctx), path.databaseId, body),
  );
  routes.add(
    'controlDeployment',
    {
      db: 'system',
      body: controlDeploymentRequestSchema,
      response: deploymentControlProposalSchema,
      rateLimit: cardLimit,
      idempotent: false,
    },
    ({ path, body, ctx }) => controlDeployment(env, signedIn(ctx), path.deploymentId, body),
  );
}
