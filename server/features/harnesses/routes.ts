/**
 * The harnesses' endpoints (A4g.4; src/api/contract/workflows.ts), mounted by the workflows module (one module, one
 * migrations folder: the harness table is ../workflows/migrations/0003_code_harnesses.sql), through the person's
 * row-level-security transaction:
 *
 *   listCodeHarnesses        every version of the project's harnesses
 *   saveCodeHarness          a person's save: active at once
 *   proposeCodeHarness       an agent's proposal: waits for a person
 *   decideCodeHarness        a person accepts or rejects a proposal
 *   getCodeHarnessTaskSetup  a task's setup under the harness it picks
 */
import {
  codeHarnessListSchema,
  codeHarnessSchema,
  codeHarnessTaskRequestSchema,
  codeHarnessTaskSetupSchema,
  decideCodeHarnessRequestSchema,
  proposeCodeHarnessRequestSchema,
  saveCodeHarnessRequestSchema,
} from '../../../src/api/worker/http/workflows.ts';
import { signedIn, type Routes } from '../../core/http/routes.ts';
import type { AppServices } from '../../core/module.ts';
import { decideHarness, harnessTaskSetup, listHarnesses, proposeHarness, saveHarness } from './service.ts';

export function harnessRoutes(routes: Routes, services: AppServices): void {
  routes.add('listCodeHarnesses', { response: codeHarnessListSchema }, ({ path, ctx }) =>
    listHarnesses(ctx.db, services, signedIn(ctx), path.projectId),
  );
  routes.add(
    'saveCodeHarness',
    { body: saveCodeHarnessRequestSchema, response: codeHarnessSchema },
    ({ path, body, ctx }) => saveHarness(ctx.db, services, signedIn(ctx), path.projectId, body),
  );
  routes.add(
    'proposeCodeHarness',
    { body: proposeCodeHarnessRequestSchema, response: codeHarnessSchema },
    ({ path, body, ctx }) => proposeHarness(ctx.db, services, signedIn(ctx), path.projectId, body),
  );
  routes.add(
    'decideCodeHarness',
    { body: decideCodeHarnessRequestSchema, response: codeHarnessSchema },
    ({ path, body, ctx }) => decideHarness(ctx.db, services, signedIn(ctx), path.projectId, path.harnessId, body),
  );
  routes.add(
    'getCodeHarnessTaskSetup',
    { body: codeHarnessTaskRequestSchema, response: codeHarnessTaskSetupSchema },
    ({ path, body, ctx }) => harnessTaskSetup(ctx.db, services, signedIn(ctx), path.projectId, path.name, body),
  );
}
