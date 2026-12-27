/**
 * The workflows module (A4g.1–A4g.3, A4g.6): the endpoints of src/api/contract/workflows.ts.
 *
 *   listCodeWorkflows / saveCodeWorkflow / getCodeWorkflowSource   a project's workflows and their versions (./service.ts)
 *   promoteCodeWorkflow / getCodeWorkflowLibrary                    the organisation's and the server's libraries
 *   runCodeWorkflow                                                 a run in the project's sandbox (./run.ts); the request
 *                                                                   holds no transaction while it runs (`db: 'system'`,
 *                                                                   each read and write its own tenant transaction)
 *   answerCodeWorkflow                                              a person's answer to an askHuman() step (./answers.ts)
 *   searchCodeWorkflowLibrary / forkCodeWorkflow / getCodeWorkflowDiff  the library: find, fork, diff (./library.ts)
 *   saveCodeWorkflowKit                                             a checking kit, proven in the sandbox (./kits.ts)
 *   listCodePlacementPolicies / saveCodePlacementPolicy             placement policies (./placement.ts)
 *   the harnesses' five                                             ../harnesses/routes.ts (its table is 0003 here)
 *
 * Removing it: delete this folder and its line in server/features/index.ts.
 */
import {
  codePlacementPolicyListSchema,
  codePlacementPolicySchema,
  codeWorkflowDiffSchema,
  codeWorkflowKitSchema,
  codeWorkflowLibraryQuerySchema,
  codeWorkflowLibrarySearchSchema,
  forkCodeWorkflowRequestSchema,
  saveCodePlacementPolicyRequestSchema,
  saveCodeWorkflowKitRequestSchema,
  answerCodeWorkflowRequestSchema,
  codeWorkflowLibraryEntrySchema,
  codeWorkflowLibrarySchema,
  codeWorkflowListSchema,
  codeWorkflowRunSchema,
  codeWorkflowSchema,
  codeWorkflowSourceSchema,
  promoteCodeWorkflowRequestSchema,
  runCodeWorkflowRequestSchema,
  saveCodeWorkflowRequestSchema,
} from '../../../src/api/worker/http/workflows.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { harnessRoutes } from '../harnesses/routes.ts';
import { answerQuestion } from './answers.ts';
import { saveKit } from './kits.ts';
import { forkWorkflow, searchLibrary, workflowDiff } from './library.ts';
import { listPolicies, savePolicy } from './placement.ts';
import { runSaved } from './run.ts';
import { listWorkflows, promoteWorkflow, saveWorkflow, workflowLibrary, workflowSource } from './service.ts';

export const workflowsModule = defineModule({
  id: 'workflows',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    routes.add('listCodeWorkflows', { response: codeWorkflowListSchema }, ({ path, ctx }) =>
      listWorkflows(ctx.db, services, signedIn(ctx), path.projectId),
    );
    routes.add(
      'saveCodeWorkflow',
      { body: saveCodeWorkflowRequestSchema, response: codeWorkflowSchema },
      ({ path, body, ctx }) => saveWorkflow(ctx.db, services, signedIn(ctx), path.projectId, body),
    );
    routes.add('getCodeWorkflowSource', { response: codeWorkflowSourceSchema }, ({ path, ctx }) =>
      workflowSource(ctx.db, services, signedIn(ctx), path.projectId, path.workflowId, path.version),
    );
    routes.add(
      'promoteCodeWorkflow',
      { body: promoteCodeWorkflowRequestSchema, response: codeWorkflowLibraryEntrySchema },
      ({ path, body, ctx }) => promoteWorkflow(ctx.db, services, signedIn(ctx), path.projectId, path.workflowId, body),
    );
    routes.add(
      'runCodeWorkflow',
      {
        body: runCodeWorkflowRequestSchema,
        response: codeWorkflowRunSchema,
        db: 'system',
        rateLimit: { bucket: 'workflows.run', limit: 120, windowSeconds: 3600 },
      },
      ({ path, body, ctx }) => runSaved(services, signedIn(ctx), path.projectId, path.workflowId, body),
    );
    routes.add(
      'answerCodeWorkflow',
      { body: answerCodeWorkflowRequestSchema, response: codeWorkflowSchema },
      ({ path, body, ctx }) => answerQuestion(ctx.db, services, signedIn(ctx), path.projectId, path.workflowId, body),
    );
    routes.add('getCodeWorkflowLibrary', { response: codeWorkflowLibrarySchema }, ({ ctx }) =>
      workflowLibrary(ctx.db, signedIn(ctx)),
    );
    routes.add(
      'searchCodeWorkflowLibrary',
      { query: codeWorkflowLibraryQuerySchema, response: codeWorkflowLibrarySearchSchema },
      ({ query, ctx }) => searchLibrary(ctx.db, services, signedIn(ctx), query),
    );
    routes.add(
      'forkCodeWorkflow',
      { body: forkCodeWorkflowRequestSchema, response: codeWorkflowSchema },
      ({ path, body, ctx }) => forkWorkflow(ctx.db, services, signedIn(ctx), path.projectId, body),
    );
    routes.add('getCodeWorkflowDiff', { response: codeWorkflowDiffSchema }, ({ path, ctx }) =>
      workflowDiff(ctx.db, services, signedIn(ctx), path.projectId, path.workflowId, path.against),
    );
    routes.add(
      'saveCodeWorkflowKit',
      {
        body: saveCodeWorkflowKitRequestSchema,
        response: codeWorkflowKitSchema,
        db: 'system',
        rateLimit: { bucket: 'workflows.kit', limit: 60, windowSeconds: 3600 },
      },
      ({ path, body, ctx }) => saveKit(services, signedIn(ctx), path.projectId, path.workflowId, body),
    );
    routes.add('listCodePlacementPolicies', { response: codePlacementPolicyListSchema }, ({ path, ctx }) =>
      listPolicies(ctx.db, services, signedIn(ctx), path.projectId),
    );
    routes.add(
      'saveCodePlacementPolicy',
      { body: saveCodePlacementPolicyRequestSchema, response: codePlacementPolicySchema },
      ({ path, body, ctx }) => savePolicy(ctx.db, services, signedIn(ctx), path.projectId, body),
    );
    harnessRoutes(routes, services);
  },
});
