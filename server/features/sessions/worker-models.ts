/**
 * Parent by request (A5.59): the models a session's parent may name for a worker, and the resolver that turns its
 * words into one of them (`start_subagent`'s `model`). The candidates are the catalogue's tool-using chat models
 * (the shipped list and what each configured vendor lists), each REACHABLE when an account or pool this person may
 * bill to serves it, its vendor still lists it, and governance does not close it here (a blocked vendor, the AI
 * policy: the same gate every call passes, read for the session's project). The words go through the one forgiving
 * matcher (`matchWorkerModel`), so "qwen 3.8" lands on the nearest real model and the card says both.
 *
 * Nothing here bills or calls a model: a named worker's calls go through the session's billed port like any other
 * (the model gate, the spend tripwire, the ledger row under the worker's own context). A person with no organisation,
 * or an app without the accounts and models modules, has no catalogue to name from: the tools are then offered
 * exactly as before (no `model`, no `escalate`, no `message_subagent`).
 *
 * The project's default worker model (its settings, `defaultWorkerModel`; 2026-11-29) is read here too, per
 * start: a worker on this app's own agent whose parent names no model runs on it (`harness: 'cuck-code'`, and with no
 * harness from a session of this app's own agent), resolved like a named one (@cuckcode/agent-runtime/subagents ›
 * harness.ts).
 */
import {
  matchWorkerModel,
  personAskedFor,
  type WorkerCatalogueModel,
  type WorkerTools,
} from '@cuckcode/agent-runtime/subagents';
import type { CatalogueModel } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { isUuid } from '../../core/ids.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { FRONTIER_CAP_DEFAULT, openableProjects, settingsOf } from '../code/projects-service.ts';
import type { AppServices } from '../../core/module.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { actorOf, sealingKey } from '../accounts/context.ts';
import { modelRefusalFor } from '../governance/model-gate.ts';
import { apiCallable, NO_API_ACCOUNT } from '../accounts/api-callable.ts';
import { callsThroughAccounts } from './hosting.ts';
import { bestPracticeMap, SHIPPED_BEST_PRACTICES } from '../models/best-practices.ts';
import { catalogue } from '../models/service.ts';
import { localTurnPieces } from './local-hosting.ts';

/** The catalogue as the matcher sees it: chat models that use tools, each reachable or not (and why it is closed). */
export function workerCandidatesOf(
  models: readonly CatalogueModel[],
  blocked: ((modelId: string) => string | null) | null,
): readonly WorkerCatalogueModel[] {
  return models
    .filter((model) => model.capabilities.includes('tools') && !model.capabilities.includes('embeddings'))
    .map((model) => {
      const closed = blocked?.(model.id) ?? null;
      return {
        modelId: model.id,
        displayName: model.displayName,
        tier: model.tier,
        reachable: model.available && model.listed && closed === null,
        blocked: closed,
        capabilities: model.capabilities,
        contextTokens: model.contextTokens,
        inputPerMTok: model.price?.inputPerMTok ?? null,
        outputPerMTok: model.price?.outputPerMTok ?? null,
        local: model.vendor === 'ollama' || model.vendor === 'local',
      };
    });
}

/** What reads the candidates (the server's own; a proof's stand-in catalogue). */
export type WorkerCandidates = (signal: AbortSignal) => Promise<readonly WorkerCatalogueModel[]>;

/** The candidates for `principal` in `projectId`, read in the person's tenant; null when there is no catalogue. */
export function serverWorkerCandidates(
  services: AppServices,
  principal: Principal,
  projectId: string,
): WorkerCandidates | null {
  const org = principal.org;
  if (org === null || !modulesRun(services, ['accounts', 'models'])) return null;
  const actor = actorOf(principal);
  return () =>
    withTenant(services.db, { userId: principal.userId, orgId: org.id }, async (db) => {
      const env = { db, key: sealingKey(services), now: services.now };
      const [{ models }, governed, callable] = await Promise.all([
        catalogue(env, actor),
        localTurnPieces(services).modelGate ? modelRefusalFor(db, { orgId: org.id, projectId }) : null,
        callsThroughAccounts(services) ? apiCallable(env, actor, projectId) : null,
      ]);
      // A worker runs on this app's own agent: a model no account can call through the API now is not reachable
      // (../accounts/api-callable.ts), whatever the catalogue's `available` says.
      return workerCandidatesOf(
        models,
        (modelId) => governed?.(modelId) ?? (callable === null || callable(modelId) ? null : NO_API_ACCOUNT),
      );
    });
}

const candidatesOverride = new WeakMap<AppServices, WorkerCandidates>();

/**
 * The project's default worker model as `principal` may read it (its settings), or null when it has none or the
 * project is not one they can see.
 */
export async function defaultWorkerModelOf(
  services: AppServices,
  principal: Principal,
  projectId: string,
): Promise<string | null> {
  if (!isUuid(projectId)) return null;
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const row = await withTenant(services.db, owner, (db) =>
    openableProjects(projectsDb(db), principal).where('p.id', '=', projectId).executeTakeFirst(),
  );
  return row === undefined ? null : settingsOf(row.settings).defaultWorkerModel;
}

/**
 * The project's Frontier-call cap per session as `principal` may read it (its settings, `frontierCap`), read at each
 * reply so raising it lets a worker stopped on the cap go on. The default when the project is not one they can see.
 */
export async function frontierCapOf(services: AppServices, principal: Principal, projectId: string): Promise<number> {
  if (!isUuid(projectId)) return FRONTIER_CAP_DEFAULT;
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const row = await withTenant(services.db, owner, (db) =>
    openableProjects(projectsDb(db), principal).where('p.id', '=', projectId).executeTakeFirst(),
  );
  return settingsOf(row?.settings ?? {}).frontierCap ?? FRONTIER_CAP_DEFAULT;
}

/** A proof's stand-in catalogue (never set by the app). */
export function setWorkerCandidates(services: AppServices, candidates: WorkerCandidates | null): void {
  if (candidates === null) candidatesOverride.delete(services);
  else candidatesOverride.set(services, candidates);
}

/**
 * What a session's `subagentToolSet` is given so its parent may name worker models (`model`, `escalate`,
 * `message_subagent`), or null where there is nothing to name from. Read per start: an account added mid-session is
 * reachable at the next worker. `personText`: the person's message this reply answers (null for none), which alone
 * opens Frontier to a named worker (they named the model, or asked for Frontier).
 */
export function workerToolsFor(
  services: AppServices,
  principal: Principal,
  projectId: string,
  personText: string | null,
): WorkerTools | null {
  const candidates = candidatesOverride.get(services) ?? serverWorkerCandidates(services, principal, projectId);
  if (candidates === null) return null;
  return {
    resolve: async (asked, { signal }) => matchWorkerModel(asked, await candidates(signal)),
    // `list_models`: the parent's briefing on what each reachable model is (tier, abilities, context, price, where).
    list: (signal) => candidates(signal),
    // Frontier's `person` way in: the person's own message (this reply's), never the parent's words alone.
    personFrontier: ({ asked }) => personAskedFor(personText, asked),
    // The project's default worker model, read per start (a change in Project settings reaches the next worker).
    defaultModel: () => defaultWorkerModelOf(services, principal, projectId),
    // Each model's best-practice note (Lab › Models › Best practices), read per call: `list_models` and a start say it.
    bestPractices: () => bestPracticesOf(services, principal),
  };
}

/** The organisation's best-practice notes by model id (the shipped ones for a person with no organisation). */
export async function bestPracticesOf(
  services: AppServices,
  principal: Principal,
): Promise<ReadonlyMap<string, string>> {
  const org = principal.org;
  if (org === null || !modulesRun(services, ['models']))
    return new Map(SHIPPED_BEST_PRACTICES.map((note) => [note.modelId, note.text]));
  return withTenant(services.db, { userId: principal.userId, orgId: org.id }, (db) => bestPracticeMap(db));
}
