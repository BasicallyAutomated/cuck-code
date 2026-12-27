/**
 * The knowledge module (A2.24, A2.26–A2.28): the plan and knowledge endpoints of src/api/contract/knowledge.ts over
 * ./service.ts. It has no tables: plans and the knowledge live in the project's own files (the project data folder).
 */
import {
  applyCodeInitRequestSchema,
  codeInitProposalSchema,
  codeInitResultSchema,
  codeKnowledgeSchema,
  codePlanActionSchema,
  codeSessionPlanSchema,
  decideCodeKnowledgeRequestSchema,
  proposeCodeInitRequestSchema,
} from '../../../src/api/worker/http/knowledge.ts';
import { notFound } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import { defineModule } from '../../core/module.ts';
import { actOnPlan, applyInit, decideKnowledge, proposeInit, projectKnowledge, sessionPlan } from './service.ts';

const session = (id: string): string => {
  if (!isUuid(id)) throw notFound('The session');
  return id;
};

export const knowledgeModule = defineModule({
  id: 'knowledge',
  routes(routes, services) {
    // SQLite has one connection: no request transaction, so a handler's reads on the app's own handle
    // never wait behind it (L.7).
    const local = { db: 'system' } as const;
    routes.add('getCodeSessionPlan', { ...local, response: codeSessionPlanSchema }, ({ path, ctx }) =>
      sessionPlan(services, signedIn(ctx), session(path.sessionId)),
    );
    routes.add(
      'actOnCodeSessionPlan',
      { ...local, body: codePlanActionSchema, response: codeSessionPlanSchema },
      ({ path, body, ctx }) => actOnPlan(services, signedIn(ctx), session(path.sessionId), body),
    );
    routes.add('getCodeKnowledge', { ...local, response: codeKnowledgeSchema }, ({ path, ctx }) =>
      projectKnowledge(services, signedIn(ctx), path.projectId),
    );
    routes.add(
      'decideCodeKnowledge',
      { ...local, body: decideCodeKnowledgeRequestSchema, response: codeKnowledgeSchema },
      ({ path, body, ctx }) => decideKnowledge(services, signedIn(ctx), path.projectId, body),
    );
    routes.add(
      'proposeCodeInit',
      { ...local, body: proposeCodeInitRequestSchema, response: codeInitProposalSchema },
      ({ path, body, ctx }) => proposeInit(services, signedIn(ctx), path.projectId, body),
    );
    routes.add(
      'applyCodeInit',
      { ...local, body: applyCodeInitRequestSchema, response: codeInitResultSchema },
      ({ path, body, ctx }) => applyInit(services, signedIn(ctx), path.projectId, body),
    );
  },
});
