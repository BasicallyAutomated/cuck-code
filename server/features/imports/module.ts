/**
 * Legacy project import (A2d.1, A2d.2, A2d.4–A2d.8; DESIGN.md § Legacy project import): src/api/contract/imports.ts
 * and ./imports-report.ts on the server.
 *
 *   ./service.ts      the requests: every source checked and every project created at once, the job queued
 *   ./runner.ts       the durable job `imports.run`: fetch, stage, inventory; resumable, with a budget
 *   ./sources.ts      folder (chunked uploads), zip, git URL, server path, a folder on a paired machine
 *   ./worker-source.ts, ./worker-open.ts   the machine path: a short Direct lease rooted at the folder, read through its file tools
 *   ./local.ts, ./local-schema.ts   the same pipeline in local mode (`cuck --server local import`), over the CLI's SQLite store
 *   ./zip.ts          safe unzip (escapes, links, bombs, caps)
 *   ./git-source.ts   the git URL's refusals and the pinned, runner-side clone
 *   ./ignore.ts       `.gitignore` and the default list
 *   ./stage.ts        the walk, the plan and the copy (links never followed)
 *   ./inventory.ts    what the project is, from its files (./inventory-rules.ts holds the tables)
 *   ./pipeline.ts     after the copy: the secret scan (./secrets.ts), the "Imported" commit (./history.ts), the
 *                     inventory, the analysis subagents (./analysis) and the report (./report)
 *   ./reimport.ts     a re-import's difference; ./reimport-request.ts its request
 *   ./tool-access.ts  `get_import_job` for an agent host
 *   ./blocks.ts       the blocks chosen on the form, saved as the project's before the job fetches a file (A2d.3)
 *   ./anyway.ts       "Import anyway for this project": a project refused for its licences alone, imported with
 *                     those licences let through in its own settings (2026-11-30; a person's decision)
 *
 * The analysis' model is the server's billed port for the importer (./analysis/model.ts), and every call honours the
 * project's blocks and the organisation's AI policy; with every allowed vendor blocked the analysis is off with that
 * reason (./analysis/gate.ts) and the report holds what needs no model.
 */
import * as z from 'zod';
import {
  codeImportJobSchema,
  codeImportPageSchema,
  createCodeImportRequestSchema,
  reimportCodeProjectRequestSchema,
} from '../../../src/api/worker/http/imports.ts';
import {
  codeImportReportSchema,
  decideCodeImportSectionRequestSchema,
} from '../../../src/api/worker/http/imports-report.ts';
import { pageQueryShape } from '../../../src/api/worker/schemas.ts';
import { signedIn } from '../../core/http/routes.ts';
import { PermanentJobError } from '../../core/jobs/queue.ts';
import { defineModule, type ServerModule } from '../../core/module.ts';
import { hostGitCloner, ownAddresses, systemResolve } from './git-source.ts';
import { DEFAULT_ANALYSIS_DEPS } from './analysis/run.ts';
import { importAnyway, releaseHeldUploads } from './anyway.ts';
import { reimport } from './reimport-request.ts';
import { decideSection, getReport } from './report/decide.ts';
import { DEFAULT_IMPORT_BUDGET, DEFAULT_RUNNER_OPTIONS, runImport, type ImportDeps } from './runner.ts';
import { createImport, getImport, listImports, RUN_ATTEMPTS, RUN_JOB } from './service.ts';
import { zipLimitsFor } from './zip.ts';
import { withFromClaude } from './report/from-claude.ts';

const listQuery = z.object({ ...pageQueryShape });
const runPayload = z.object({ importId: z.uuid() });

export const DEFAULT_IMPORT_DEPS: ImportDeps = {
  cloner: hostGitCloner,
  resolve: systemResolve,
  selfAddresses: ownAddresses,
  zipLimits: zipLimitsFor(DEFAULT_IMPORT_BUDGET),
  budget: DEFAULT_IMPORT_BUDGET,
  runner: DEFAULT_RUNNER_OPTIONS,
  analysis: DEFAULT_ANALYSIS_DEPS,
};

/** The module over `deps` (tests give it a local git origin, a fake resolver, a small budget). */
export function createImportsModule(deps: ImportDeps = DEFAULT_IMPORT_DEPS): ServerModule {
  return defineModule({
    id: 'imports',
    // A project refused for its licences alone kept its uploads for "import anyway" (./anyway.ts): deleting it lets go.
    hooks: { releaseProject: (projectId, services) => releaseHeldUploads(services.db, projectId) },
    migrations: new URL('./migrations/', import.meta.url),
    jobs: (services) => ({
      [RUN_JOB]: async (payload, context) => {
        const parsed = runPayload.safeParse(payload);
        if (!parsed.success) throw new PermanentJobError('imports.run: bad payload');
        await runImport(services, deps, parsed.data.importId, {
          signal: context.signal,
          attempt: context.attempt,
          maxAttempts: RUN_ATTEMPTS,
          log: context.log,
        });
      },
    }),
    routes(routes, services) {
      routes.add(
        'createCodeImport',
        { body: createCodeImportRequestSchema, response: codeImportJobSchema },
        async ({ body, ctx }) => createImport(ctx.db, services, deps, signedIn(ctx), body),
      );
      routes.add('getCodeImport', { response: codeImportJobSchema }, async ({ path, ctx }) =>
        getImport(ctx.db, signedIn(ctx), path.importId),
      );
      routes.add('listCodeImports', { query: listQuery, response: codeImportPageSchema }, async ({ query, ctx }) =>
        listImports(ctx.db, signedIn(ctx), query),
      );
      routes.add('getCodeImportReport', { response: codeImportReportSchema }, async ({ path, ctx }) =>
        withFromClaude(ctx.db, services, await getReport(ctx.db, signedIn(ctx), path.importId, path.itemId)),
      );
      routes.add(
        'decideCodeImportSection',
        { body: decideCodeImportSectionRequestSchema, response: codeImportReportSchema },
        async ({ path, body, ctx }) =>
          withFromClaude(ctx.db, services, await decideSection(ctx.db, services, signedIn(ctx), path, body)),
      );
      routes.add(
        'reimportCodeProject',
        { body: reimportCodeProjectRequestSchema, response: codeImportJobSchema },
        async ({ path, body, ctx }) => reimport(ctx.db, services, deps, signedIn(ctx), path, body),
      );
      routes.add('importCodeProjectAnyway', { response: codeImportJobSchema }, async ({ path, ctx }) =>
        importAnyway(ctx.db, services, signedIn(ctx), path),
      );
    },
  });
}

export const importsModule = createImportsModule();
