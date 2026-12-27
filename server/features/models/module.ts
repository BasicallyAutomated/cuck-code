/** The models module (src/api/contract/models.ts): the catalogue, the role chains, the ladder and its routing mode. */
import {
  modelBestPracticesSchema,
  modelChainListSchema,
  modelChainSchema,
  modelCatalogueSchema,
  modelInstructionListSchema,
  modelLadderSchema,
  modelListingSchema,
  reindexEmbeddingsResultSchema,
  routingModeQuerySchema,
  routingModeViewSchema,
  setModelBestPracticesRequestSchema,
  setModelChainRequestSchema,
  setModelLadderRequestSchema,
  setDecisionModelRequestSchema,
  setModelInstructionRequestSchema,
  setRouterModelRequestSchema,
  setRoutingModeRequestSchema,
} from '../../../src/api/worker/http/models.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { actorOf, envOf } from '../accounts/context.ts';
import { evaluatesOnSave, requestEvaluation } from '../evaluations/trigger.ts';
import { knowledgeAI } from '../knowledge-bases/ai.ts';
import { inUseLookup, reindexAfterEmbedderChange } from '../knowledge-bases/embedder-change.ts';
import { keepVectorsAfterChange, storedVectorsId } from '../knowledge-bases/embedder-keep.ts';
import { getBestPractices, setBestPractices } from './best-practices.ts';
import { setDecisionModel } from './decision-settings.ts';
import { getLadder, getRoutingMode, routingModeView, setLadder, setRouterModel, setRoutingMode } from './ladder.ts';
import { listModelInstructions, setModelInstruction } from './instructions.ts';
import { catalogue, chains, setChain } from './service.ts';

export const modelsModule = defineModule({
  id: 'models',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, services) {
    routes.add('listModelCatalogue', { response: modelCatalogueSchema }, async ({ ctx }) => {
      // The vendors' own lists, read at start: the first answer after a boot waits for them, briefly.
      await services.models.ready?.();
      return catalogue(envOf(ctx, services), actorOf(signedIn(ctx)));
    });
    // Where the live models come from (core/llm/live-catalogue.ts): each source's last listing, or why it failed;
    // Settings › My AI accounts shows it, and its Refresh models asks every source now.
    const listing = () => services.models.listingStatus?.() ?? { sources: [], accountsError: null };
    routes.add('getModelListing', { response: modelListingSchema }, ({ ctx }) => {
      signedIn(ctx);
      return Promise.resolve(listing());
    });
    // Each press asks every vendor (a press while a listing runs asks once more after it).
    const refreshLimit = { bucket: 'models.listing-refresh', limit: 60, windowSeconds: 3600 } as const;
    routes.add('refreshModelListing', { response: modelListingSchema, rateLimit: refreshLimit }, async ({ ctx }) => {
      signedIn(ctx);
      await services.models.refresh?.({ force: true });
      return listing();
    });
    routes.add('listModelChains', { response: modelChainListSchema }, async ({ ctx }) => {
      await services.models.ready?.();
      const actor = actorOf(signedIn(ctx));
      // The Embedder's and Reranker's rows say which model knowledge and memory really call, and from where.
      return chains(ctx.db, envOf(ctx, services), actor, {
        inUse: inUseLookup(services, ctx.db, { orgId: actor.orgId, userId: actor.userId }),
      });
    });
    // A chain or the ladder changing never runs the evaluations by itself (they cost real model calls): Lab › Models
    // offers "Evaluate these models" with the count and the calls first (runModelEvaluations `changed`). Only with
    // EVALUATIONS_AUTO_RUN on does a save queue them (A4b.10), in this request's transaction so the job exists only if
    // the change commits; "Restore the default" (an empty list) never does.
    routes.add(
      'setModelChain',
      { body: setModelChainRequestSchema, response: modelChainSchema },
      async ({ body, ctx }) => {
        const actor = actorOf(signedIn(ctx));
        const embedder = body.role === 'embedder' && body.featureKey === null;
        const scope = { orgId: actor.orgId, projectId: null, userId: actor.userId, db: ctx.db };
        const chain = await setChain(ctx.db, envOf(ctx, services), actor, services.now(), body);
        // A new embedder no longer re-embeds by itself (2026-11-26): the vectors made so far stay in use, and
        // Lab › Models offers Re-index everything for a model that is not compatible (./embedder-keep.ts).
        if (embedder) {
          const own = (await knowledgeAI(services, scope, { only: 'embedder', ownId: true })).embedder?.model ?? null;
          await keepVectorsAfterChange(
            ctx.db,
            actor.orgId,
            await storedVectorsId(ctx.db, actor.orgId),
            own,
            services.now(),
          );
        }
        if (evaluatesOnSave(services.config, body.entries))
          await requestEvaluation(ctx.db, { orgId: actor.orgId, userId: actor.userId });
        return chain;
      },
    );
    // Re-index everything after a change of embedder: the kept vectors are forgotten and every index and memory's notes
    // are embedded again by the new model, in the background (search goes by words for a base until it is done).
    routes.add('reindexEmbeddings', { response: reindexEmbeddingsResultSchema }, async ({ ctx }) => {
      const actor = actorOf(signedIn(ctx));
      return { indexes: await reindexAfterEmbedderChange(services, ctx.db, actor.orgId) };
    });
    // Extra instructions per model (./instructions.ts): added to the system prompt of every turn that model answers.
    routes.add('listModelInstructions', { response: modelInstructionListSchema }, ({ ctx }) =>
      listModelInstructions(ctx.db, actorOf(signedIn(ctx)).orgId),
    );
    routes.add(
      'setModelInstruction',
      { body: setModelInstructionRequestSchema, response: modelInstructionListSchema },
      async ({ body, ctx }) => {
        await services.models.ready?.();
        return setModelInstruction(ctx.db, actorOf(signedIn(ctx)), services.now(), body);
      },
    );
    routes.add('getModelLadder', { response: modelLadderSchema }, ({ ctx }) => {
      actorOf(signedIn(ctx));
      return getLadder(ctx.db);
    });
    routes.add(
      'setModelLadder',
      { body: setModelLadderRequestSchema, response: modelLadderSchema },
      async ({ body, ctx }) => {
        const actor = actorOf(signedIn(ctx));
        const ladder = await setLadder(ctx.db, actor, services.now(), body);
        if (evaluatesOnSave(services.config, body.entries))
          await requestEvaluation(ctx.db, { orgId: actor.orgId, userId: actor.userId });
        return ladder;
      },
    );
    // Best-practice notes per model (./best-practices.ts), beside the ladder: what a worker's parent reads.
    routes.add('getModelBestPractices', { response: modelBestPracticesSchema }, ({ ctx }) => {
      actorOf(signedIn(ctx));
      return getBestPractices(ctx.db);
    });
    routes.add(
      'setModelBestPractices',
      { body: setModelBestPracticesRequestSchema, response: modelBestPracticesSchema },
      ({ body, ctx }) => setBestPractices(ctx.db, actorOf(signedIn(ctx)), services.now(), body),
    );
    routes.add(
      'getRoutingMode',
      { query: routingModeQuerySchema, response: routingModeViewSchema },
      ({ query, ctx }) => {
        const principal = signedIn(ctx);
        actorOf(principal);
        return getRoutingMode(ctx.db, services, principal, query);
      },
    );
    routes.add(
      'setRoutingMode',
      { body: setRoutingModeRequestSchema, response: routingModeViewSchema },
      ({ body, ctx }) => {
        const principal = signedIn(ctx);
        return setRoutingMode(ctx.db, services, principal, actorOf(principal), services.now(), body);
      },
    );
    routes.add(
      'setRouterModel',
      { body: setRouterModelRequestSchema, response: routingModeViewSchema },
      ({ body, ctx }) => {
        const principal = signedIn(ctx);
        return setRouterModel(ctx.db, services, principal, actorOf(principal), services.now(), body);
      },
    );
    routes.add(
      'setDecisionModel',
      { body: setDecisionModelRequestSchema, response: routingModeViewSchema },
      ({ body, ctx }) => {
        const principal = signedIn(ctx);
        return setDecisionModel(ctx.db, actorOf(principal), services.now(), body).then(() =>
          routingModeView(ctx.db, null, null),
        );
      },
    );
  },
});
