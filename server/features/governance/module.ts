/**
 * Where information goes, and blocking it (A4b.1, A4b.2, A4b.4, A4b.5; docs/architecture/governance.md).
 *
 *   getAiPolicy / updateAiPolicy            the organisation's AI policy (members read it; `org.manage` sets it)
 *   getOrgBlocks / updateOrgBlocks          the organisation's blocks, applied to every project of it
 *   getCodeProjectDataTrail                 "where this project's information went", beside its blocks
 *   updateCodeProjectBlocks                 the project's own blocks (its managers); a running sandbox takes them
 *
 * The gates live with the surfaces they guard and ask this folder: the model port (./model-gate.ts), web search and
 * page reads (./web.ts), the sandbox proxy (server/features/sandbox-egress/policy.ts), the Claude Code engine, the
 * MCP connector, pushes and memory extraction (./gates.ts). Every one of them writes the trail through ./store.ts.
 *
 * Removing it: delete this folder, its line in server/features/index.ts and the gates' lines; the model port and the
 * proxy check `governancePresent` and then do what they did before (no policy, no blocks, no trail).
 */
import {
  aiPolicySchema,
  aiPolicyViewSchema,
  codeProjectDataTrailSchema,
  governanceBlockListSchema,
  updateGovernanceBlocksSchema,
} from '../../../src/api/worker/http/data-trail.ts';
import {
  updateWebSearchSettingSchema,
  webSearchSettingViewSchema,
  webSearchTestResultSchema,
} from '../../../src/api/worker/http/governance.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { pruneTrail } from './store.ts';
import { setWebSearch, testWebSearch, webSearchView } from './web-search-setting.ts';
import { aiPolicyView, orgBlocks, projectDataTrail, setAiPolicy, setOrgBlocks, setProjectBlocks } from './service.ts';

const PRUNE_MS = 60 * 60_000;

export const governanceModule = defineModule({
  id: 'governance',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, app) {
    // SQLite has one connection: no request transaction, so a handler's reads on the app's own handle
    // never wait behind it (L.7).
    const local = { db: 'system' } as const;
    routes.add('getAiPolicy', { ...local, response: aiPolicyViewSchema }, ({ ctx }) =>
      aiPolicyView(ctx.db, signedIn(ctx), app.now()),
    );
    routes.add('updateAiPolicy', { ...local, body: aiPolicySchema, response: aiPolicyViewSchema }, ({ body, ctx }) =>
      setAiPolicy(app.db, signedIn(ctx), body, app.now()),
    );
    routes.add('getOrgBlocks', { ...local, response: governanceBlockListSchema }, ({ ctx }) =>
      orgBlocks(ctx.db, signedIn(ctx)),
    );
    routes.add(
      'updateOrgBlocks',
      { ...local, body: updateGovernanceBlocksSchema, response: governanceBlockListSchema },
      ({ body, ctx }) => setOrgBlocks(app.db, signedIn(ctx), body, app.now()),
    );
    routes.add('getWebSearchSetting', { ...local, response: webSearchSettingViewSchema }, ({ ctx }) =>
      webSearchView(ctx.services, signedIn(ctx)),
    );
    routes.add(
      'updateWebSearchSetting',
      { ...local, body: updateWebSearchSettingSchema, response: webSearchSettingViewSchema },
      ({ body, ctx }) => setWebSearch(ctx.services, signedIn(ctx), body, app.now()),
    );
    routes.add('testWebSearchSetting', { ...local, response: webSearchTestResultSchema }, ({ ctx }) =>
      testWebSearch(ctx.services, signedIn(ctx), app.now()),
    );
    routes.add('getCodeProjectDataTrail', { ...local, response: codeProjectDataTrailSchema }, ({ path, ctx }) =>
      projectDataTrail(ctx.db, ctx.services, signedIn(ctx), path.projectId),
    );
    routes.add(
      'updateCodeProjectBlocks',
      { ...local, body: updateGovernanceBlocksSchema, response: codeProjectDataTrailSchema },
      ({ path, body, ctx }) => setProjectBlocks(ctx.db, ctx.services, signedIn(ctx), path.projectId, body),
    );
  },
  http(fastify, app) {
    let tick: NodeJS.Timeout | undefined;
    fastify.addHook('onReady', () => {
      tick = setInterval(() => {
        pruneTrail(app.db, app.now()).catch((error: unknown) => {
          app.log.warn({ err: error }, 'governance: could not prune the data trail');
        });
      }, PRUNE_MS);
      tick.unref();
      return Promise.resolve();
    });
    fastify.addHook('preClose', () => {
      clearInterval(tick);
      return Promise.resolve();
    });
  },
});
