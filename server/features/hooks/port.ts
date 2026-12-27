/**
 * The runtime's `HookPort` for a person's code sessions (A5.2): the project's ENABLED hooks, run by the runtime's
 * hook runner in the project's sandbox, and each run recorded (`code_hook_runs`, what the Hooks panel lists).
 *
 * Where a hook runs is decided HERE, from where the project's commands run (server/features/code/workspace.ts):
 * The old hosted build's execution is the project's runner sandbox, so the runner gets `where: 'sandbox'`; local mode runs
 * them on the person's own machine, in the local sandbox by default (`sandbox`) or directly when they turned it off
 * (`leased`: their own machine), exactly where the agent's commands run. Nothing here starts a process of its own.
 */
import type { Kysely } from 'kysely';
import {
  createHookPort,
  createHookRunner,
  type HookPort,
  type HookRunRecord,
  type HookSandbox,
} from '@cuckcode/agent-runtime/hooks';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { isUuid } from '../../core/ids.ts';
import { openForCode, workspacesOf } from '../code/workspace.ts';
import { appDataPathsOf, sandboxChoice, sandboxedProcesses } from '../sessions/local-sandbox.ts';
import { hooksDb } from './repo.ts';
import { HOOK_RULES, specOf, type HookRules } from './service.ts';

/** Where `principal`'s hooks for a project run: where its commands run. */
export function projectHookSandbox(
  services: AppServices,
  principal: Principal,
): (projectId: string, signal: AbortSignal) => Promise<HookSandbox | null> {
  return async (projectId) => {
    const project = await withTenant(services.db, tenantOf(principal), (db) =>
      openForCode(db, services, principal, projectId, 'work'),
    );
    const execution = await workspacesOf(services).execution(project);
    // This machine is the person's own, and its commands run where the agent's do (L.5): in the local
    // sandbox by default (bubblewrap: only the project folder writable), or directly when the person turned it off
    // (LOCAL_SANDBOX=off) or the machine cannot make one, which is the trust of a machine of theirs (`leased`).
    // Accounts phase 5: a person who is not one of this app's admins gets the app's own data hidden in it, and with no
    // sandbox here their hooks never run (`hub`: this server's own machine runs no hook), never directly on it.
    const admin = isServerAdmin(principal);
    const choice = await sandboxChoice(services.config.LOCAL_SANDBOX);
    if (choice.kind === 'sandboxed') {
      const options = admin ? {} : { hide: appDataPathsOf(services.config) };
      return {
        where: 'sandbox',
        processes: sandboxedProcesses(execution.processes, choice.tool, project.dir, options),
        env: execution.baseEnv,
      };
    }
    return { where: admin ? 'leased' : 'hub', processes: execution.processes, env: execution.baseEnv };
  };
}

const tenantOf = (principal: Principal) => ({ userId: principal.userId, orgId: principal.org?.id ?? null });

async function recordRun(db: Kysely<CoreTables>, run: HookRunRecord): Promise<void> {
  await hooksDb(db)
    .insertInto('code_hook_runs')
    .values({
      project_id: run.projectId,
      hook_id: run.hookId,
      session_id: run.sessionId,
      event: run.event,
      decision: run.verdict.decision,
      reason: run.verdict.reason?.slice(0, 2000) ?? null,
      outcome: run.outcome,
      detail: run.detail?.slice(0, 2000) ?? null,
      duration_ms: Math.round(run.durationMs),
      ran_at: new Date(run.at),
    })
    .execute();
}

export interface HookPortOptions {
  readonly rules?: HookRules;
  /** Where the hooks run; default the project's sandbox. The proof plants a wrong one (a mutant). */
  readonly sandbox?: (projectId: string, signal: AbortSignal) => Promise<HookSandbox | null>;
}

export function hookPortFor(services: AppServices, principal: Principal, options: HookPortOptions = {}): HookPort {
  const rules = options.rules ?? HOOK_RULES;
  return createHookPort(
    // A session on no stored project (a stand-in in a test) has no hooks to read.
    async (projectId, event) =>
      !isUuid(projectId)
        ? []
        : withTenant(services.db, tenantOf(principal), async (db) =>
            (await rules.enabled(hooksDb(db), projectId, event)).map(specOf),
          ),
    createHookRunner({
      sandbox: options.sandbox ?? projectHookSandbox(services, principal),
      clock: { now: () => services.now().getTime() },
      onRun: (run) =>
        withTenant(services.db, tenantOf(principal), (db) => recordRun(db, run)).catch((error: unknown) => {
          services.log.warn({ err: error, hookId: run.hookId }, 'hooks: could not record a run');
        }),
    }),
  );
}
