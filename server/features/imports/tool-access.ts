/**
 * What an agent host gives the import tools (packages/agent-runtime/src/tools/imports), for the person a session runs
 * as. Reading: the person's own jobs and nothing else (`created_by` is named explicitly, so another person's job
 * answers "not found", the same as one that does not exist). Starting: `createImport` and `reimport` themselves, the
 * functions behind the Import screen's endpoints, run in the person's own tenant (row-level security on), so the
 * source checks, the scope's rules, the storage limit and the job's budget are the screen's, and a request outside
 * the person's rights is refused with the screen's message. The server's session wiring passes
 * `createImportToolSet(importAccessFor(services, principal))` in `extraToolSets`.
 */
import type { CreateProjectAnswer, ImportAccess, ImportSource, ImportStartAnswer } from '@cuckcode/agent-runtime/tools';
import type { CodeImportJob, CodeImportSource } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { DEFAULT_IMPORT_DEPS } from './module.ts';
import type { ImportDeps } from './runner.ts';
import { reimport } from './reimport-request.ts';
import { createImport, getImport, listImports } from './service.ts';
import { createProject } from '../code/projects-service.ts';
import { fillProjectFolder } from '../code/sample.ts';

const sourceOf = (source: ImportSource): CodeImportSource => source;

function refusal(error: unknown): ImportStartAnswer & CreateProjectAnswer {
  if (!(error instanceof HttpError)) throw error;
  const reason =
    error.code === 'forbidden' || error.code === 'not_found'
      ? 'withheld'
      : error.code === 'validation' || error.code === 'quota_exceeded' || error.code === 'conflict'
        ? 'refused'
        : 'failed';
  return { ok: false, reason, message: error.message };
}

export function importAccessFor(
  services: AppServices,
  principal: Principal,
  deps: ImportDeps = DEFAULT_IMPORT_DEPS,
): ImportAccess {
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const started = (job: CodeImportJob): ImportStartAnswer => ({ ok: true, job });
  return {
    async start(request) {
      try {
        return started(
          await withTenant(services.db, tenant, (db) =>
            createImport(db, services, deps, principal, {
              projects: [
                {
                  name: request.name,
                  ...(request.scope === undefined ? {} : { scope: request.scope }),
                  source: sourceOf(request.source),
                },
              ],
            }),
          ),
        );
      } catch (error) {
        return refusal(error);
      }
    },
    // create_project (2026-12-11): an empty project, as the Code tab's New project makes one.
    async create(request) {
      const source = { kind: 'empty' } as const;
      try {
        const project = await withTenant(services.db, tenant, (db) =>
          createProject(
            db,
            services,
            principal,
            { name: request.name, ...(request.scope === undefined ? {} : { scope: request.scope }), source },
            { fill: (dir) => fillProjectFolder(services, dir, source, undefined) },
          ),
        );
        return { ok: true, project: { id: project.id, name: project.name, scope: project.scope } };
      } catch (error) {
        return refusal(error);
      }
    },
    async again(importId, itemId, source) {
      try {
        return started(
          await withTenant(services.db, tenant, (db) =>
            reimport(db, services, deps, principal, { importId, itemId }, { source: sourceOf(source) }),
          ),
        );
      } catch (error) {
        return refusal(error);
      }
    },
    async get(importId) {
      try {
        return await getImport(services.db, principal, importId);
      } catch (error) {
        if (error instanceof HttpError && error.code === 'not_found') return null;
        throw error;
      }
    },
    async recent(limit) {
      return (await listImports(services.db, principal, { limit })).data;
    },
  };
}
