/**
 * Connections › AutoHUB (L.19, the app's half of P.1; docs/architecture/app-link.md): this app linked to a hub's
 * app plugin (hub API 2.0, packages/sdk/src/hub/app-link) by a one-time code and a device key.
 *
 *   ./service.ts    status, pair, unlink, enqueueAppLinkRow (the producers' door to the outbox)
 *   ./runner.ts     the live link: handshake, the stream down and its heartbeats, reconnects, batches up, the outbox
 *   ./projects.ts   what the hub may reach: every project but the hidden ones; secrets as references only
 *   ./projects-kick.ts  P.9: a project made, renamed or deleted here sends the set to the hub at once
 *   ./key.ts        the device key sealed under the app secret (L.2)
 *   ./remote.ts     2.1: the hub's `api.call` on this app's own Code API, as the local person (hidden, secrets)
 *   ./events.ts     2.1: session and realtime events up, resumable after a drop
 *   ./ops/          2.1: the typed ops (sessions, tasks, machines, test runs, linked jobs) and their dispatcher
 *   ./hub-calls.ts  P.18: a hub call runs at the mode the hub asked (its P.24 gate admitted it), the sandbox kept
 *   ./hub-reads.ts  2.1, the app asking the hub: P.17's memory read and P.5's Launch Site picker
 *   ./hosted-ui.ts  2.8: the app's own UI inside AutoHUB, page tunnels into the page door (./page-door.ts), and the
 *                   person's "Open this app inside AutoHUB"
 *   ./coalesce.ts   2.8: batches up coalesced while one is in flight
 *   ./page-identity.ts, ./hub-people.ts, ./hub-welcome.ts  2.11 (accounts phase 4a): who a page inside AutoHUB is,
 *                   which app person each AutoHUB person is, and the welcome of one who is nobody here yet
 *   ../../core/link the connector's backoff and the dialect-free outbox
 *
 * Local mode (LOCAL_MODULES). The routes are the person's own (local identity, signed in); nothing here answers the
 * hub (the hub never reaches `/v1/app-link…`, ./remote.ts): the app only dials out. They run on the system handle (`db: 'system'`), never inside a request transaction:
 * pairing waits on the hub, and SQLite's one connection must not be held across a network call.
 */
import {
  appLinkJobFileSentSchema,
  appLinkJobsQuerySchema,
  appLinkJobsSchema,
  appLinkProjectJobSchema,
  appLinkProjectsSchema,
  appLinksSchema,
  appLinkStatusSchema,
  linkAppLinkProjectJobRequestSchema,
  appLinkPluginPackagesSchema,
  appLinkPluginStagedSchema,
  stageAppLinkPluginRequestSchema,
  appLinkPublishedSchema,
  appLinkPublishStateSchema,
  publishAppLinkProjectRequestSchema,
  pairAppLinkRequestSchema,
  setAppLinkHostedUiRequestSchema,
  sendAppLinkProjectFileRequestSchema,
  setAppLinkProjectRequestSchema,
} from '../../../src/api/worker/http/app-link.ts';
import {
  completeHubWelcomeRequestSchema,
  getHubWelcomeResultSchema,
  sessionSchema,
} from '../../../src/api/worker/http/auth.ts';
import {
  decideHubApprovalRequestSchema,
  decideHubPublishRequestSchema,
  hubApprovalPartSchema,
  hubCardSchema,
  hubPublishPartSchema,
} from '../../../src/api/worker/http/hub-cards.ts';
import { assertPersonPress, decideApproval, decidePublish, readCard } from './hub-tools/decide.ts';
import { plantHubNotes } from './hub-tools/notes.ts';
import { plantHubSearch } from './hub-search.ts';
import { loadHubToolsOffer } from './hub-tools/offer.ts';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import { forbidden } from '../../core/errors.ts';
import { signedIn, type HandlerContext, type RouteRateLimit } from '../../core/http/routes.ts';
import { defineModule } from '../../core/module.ts';
import { relaysOf } from './events.ts';
import { gameServerLinksOf } from './ops/game-server.ts';
import { enrichHubCall, hubCallBucket } from './hub-calls.ts';
import { sendJobFile } from './job-files.ts';
import {
  linkProjectJob,
  listHubJobs,
  plantHubMemoryReader,
  projectJob,
  releaseDeletedProject,
  unlinkProjectJob,
} from './hub-reads.ts';
import { projectEntries, setProjectVisible } from './projects.ts';
import { kickProjectSetOnChange } from './projects-kick.ts';
import { registerListenAddress, registerLocalApi } from './remote.ts';
import { listLinks } from './repo.ts';
import { kickAll, runnerFor, runnersOf } from './runner.ts';
import {
  existingLink,
  linkStatus,
  linkStatuses,
  onlyOneLink,
  pairApp,
  setAppLinkHostedUi,
  unlinkApp,
} from './service.ts';
import { closeHostedUi, loadHostedUi } from './hosted-ui.ts';
import { completeHubWelcome, hubWelcome } from './hub-welcome.ts';
import { workDriverFor } from './work.ts';
import { listPluginPackages, stagePluginPackage } from './plugin-builder/stage.ts';
import { publishProgress, publishRoute } from './transfers/routes.ts';
import { resumeMoves } from './transfers/resume.ts';
import { onHub } from './hub-tools/page-url.ts';

/** The welcome's choices per address (the viewer's page address), on top of its sign-in lockout (./hub-welcome.ts). */
const HUB_WELCOME_LIMIT: RouteRateLimit = { bucket: 'auth.hubWelcome', limit: 20, windowSeconds: 600 };

/**
 * One of this app's admins, else 403 (accounts phase 4a): a paired AutoHUB vouches for who opens this app inside it
 * (./page-identity.ts), so which hub is paired, and whether the app opens inside it, is never anyone else's to change.
 */
function linkAdmin(ctx: HandlerContext): Principal {
  const principal = signedIn(ctx);
  if (!isServerAdmin(principal)) throw forbidden("Only this app's admins pair, unpair or open it inside AutoHUB.");
  return principal;
}

export const appLinkModule = defineModule({
  id: 'app-link',
  migrations: new URL('./migrations/', import.meta.url),
  hooks: { enrichPrincipal: enrichHubCall, rateLimitBucket: hubCallBucket, releaseProject: releaseDeletedProject },
  routes(routes) {
    routes.add('getAppLink', { response: appLinkStatusSchema, db: 'system' }, ({ ctx }) => {
      signedIn(ctx);
      return linkStatus(ctx.services);
    });
    routes.add(
      'pairAppLink',
      { body: pairAppLinkRequestSchema, response: appLinkStatusSchema, db: 'system' },
      ({ body, ctx }) => {
        const principal = linkAdmin(ctx);
        return pairApp(
          ctx.services,
          {
            hubUrl: body.hubUrl,
            code: body.code,
            ...(body.name === undefined ? {} : { name: body.name }),
          },
          principal.userId,
        );
      },
    );
    // The single link's routes (before 4b): the primary link; with more than one, a change names its link (409).
    routes.add('unlinkApp', { response: appLinkStatusSchema, db: 'system' }, async ({ ctx }) => {
      linkAdmin(ctx);
      await onlyOneLink(ctx.services, 'unlink');
      return unlinkApp(ctx.services);
    });
    routes.add(
      'setAppLinkHostedUi',
      { body: setAppLinkHostedUiRequestSchema, response: appLinkStatusSchema, db: 'system' },
      async ({ body, ctx }) => {
        linkAdmin(ctx);
        await onlyOneLink(ctx.services, 'switch');
        return setAppLinkHostedUi(ctx.services, body.enabled);
      },
    );
    // Accounts phase 4b: every link, and each by its id (pairing, unpairing and the switch stay this app's admins').
    routes.add('listAppLinks', { response: appLinksSchema, db: 'system' }, async ({ ctx }) => {
      signedIn(ctx);
      return { links: await linkStatuses(ctx.services) };
    });
    routes.add('unlinkAppLinkById', { response: appLinkStatusSchema, db: 'system' }, async ({ path, ctx }) => {
      linkAdmin(ctx);
      await existingLink(ctx.services, path.linkId);
      return unlinkApp(ctx.services, path.linkId);
    });
    routes.add(
      'setAppLinkHostedUiById',
      { body: setAppLinkHostedUiRequestSchema, response: appLinkStatusSchema, db: 'system' },
      async ({ path, body, ctx }) => {
        linkAdmin(ctx);
        await existingLink(ctx.services, path.linkId);
        return setAppLinkHostedUi(ctx.services, body.enabled, path.linkId);
      },
    );
    routes.add('listAppLinkProjects', { response: appLinkProjectsSchema, db: 'system' }, async ({ ctx }) => {
      signedIn(ctx);
      return { projects: await projectEntries(ctx.services.db) };
    });
    routes.add(
      'setAppLinkProject',
      { body: setAppLinkProjectRequestSchema, response: appLinkProjectsSchema, db: 'system' },
      async ({ path, body, ctx }) => {
        signedIn(ctx);
        await setProjectVisible(ctx.services.db, path.projectId, body.visible);
        // Every hub reaches the same projects: each hears the set again.
        kickAll(ctx.services, 'projects');
        return { projects: await projectEntries(ctx.services.db) };
      },
    );
    // P.5: the Launch Site picker (the hub's routes, signed; ./hub-reads.ts).
    routes.add(
      'listAppLinkJobs',
      { query: appLinkJobsQuerySchema, response: appLinkJobsSchema, db: 'system' },
      async ({ query, ctx }) => {
        signedIn(ctx);
        return { jobs: await listHubJobs(ctx.services, query.search ?? '') };
      },
    );
    routes.add('getAppLinkProjectJob', { response: appLinkProjectJobSchema, db: 'system' }, ({ path, ctx }) => {
      signedIn(ctx);
      return projectJob(ctx.services, path.projectId);
    });
    routes.add(
      'linkAppLinkProjectJob',
      { body: linkAppLinkProjectJobRequestSchema, response: appLinkProjectJobSchema, db: 'system' },
      ({ path, body, ctx }) => {
        signedIn(ctx);
        return linkProjectJob(ctx.services, path.projectId, body);
      },
    );
    routes.add('unlinkAppLinkProjectJob', { response: appLinkProjectJobSchema, db: 'system' }, ({ path, ctx }) => {
      signedIn(ctx);
      return unlinkProjectJob(ctx.services, path.projectId);
    });
    // P.5: "Send to the job's files" (./job-files.ts).
    routes.add(
      'sendAppLinkProjectFile',
      { body: sendAppLinkProjectFileRequestSchema, response: appLinkJobFileSentSchema, db: 'system' },
      ({ path, body, ctx }) => {
        signedIn(ctx);
        return sendJobFile(ctx.services, path.projectId, body.path, body.offer === true);
      },
    );
    // P.9: Publish to AutoHUB (./transfers/publish.ts).
    routes.add(
      'publishAppLinkProject',
      { body: publishAppLinkProjectRequestSchema, response: appLinkPublishedSchema, db: 'system' },
      ({ path, body, ctx }) => {
        signedIn(ctx);
        return publishRoute(ctx.services, path.projectId, body.title, {
          network: body.network === true,
          ...(body.businessId === undefined ? {} : { businessId: body.businessId }),
        });
      },
    );
    // P.9: how the project's newest publish is going (the Publish dialog's progress).
    routes.add('getAppLinkPublish', { response: appLinkPublishStateSchema, db: 'system' }, async ({ path, ctx }) => {
      signedIn(ctx);
      return publishProgress(ctx.services, path.projectId);
    });
    // P.12: the plugins this project's session packed, and "Stage in AutoHUB" (./plugin-builder/stage.ts). The request
    // IS the person's yes (the dialog asks first); the agent's tool is gated by the session's permission mode.
    routes.add(
      'listAppLinkPluginPackages',
      { response: appLinkPluginPackagesSchema, db: 'system' },
      ({ path, ctx }) => {
        signedIn(ctx);
        return listPluginPackages(ctx.services, path.projectId);
      },
    );
    routes.add(
      'stageAppLinkPlugin',
      { body: stageAppLinkPluginRequestSchema, response: appLinkPluginStagedSchema, db: 'system' },
      ({ path, body, ctx }) => {
        signedIn(ctx);
        return stagePluginPackage(ctx.services, path.projectId, body.path, true);
      },
    );
    // Hub API 2.3 (./hub-tools/): the person's own presses on a session's hub cards (never the hub's, never a tool's),
    // and a card as it stands now.
    routes.add(
      'decideHubApproval',
      { body: decideHubApprovalRequestSchema, response: hubApprovalPartSchema, db: 'system', idempotent: false },
      ({ path, body, ctx }) => {
        assertPersonPress(signedIn(ctx), ctx.request);
        return decideApproval(ctx.services, path.approvalId, body);
      },
    );
    routes.add(
      'decideHubPublish',
      { body: decideHubPublishRequestSchema, response: hubPublishPartSchema, db: 'system', idempotent: false },
      ({ path, body, ctx }) => {
        assertPersonPress(signedIn(ctx), ctx.request);
        return onHub(ctx.services, decidePublish(ctx.services, path.publishId, body));
      },
    );
    routes.add('getHubCard', { response: hubCardSchema, db: 'system' }, ({ path, ctx }) => {
      signedIn(ctx);
      return onHub(ctx.services, readCard(ctx.services, path.cardId));
    });
    // Accounts phase 4a: the welcome of an AutoHUB person who is nobody here yet (anonymous in the contract: the
    // handlers check the launch token and who asks themselves, ./hub-welcome.ts).
    routes.add('getHubWelcome', { response: getHubWelcomeResultSchema }, ({ ctx }) =>
      hubWelcome(ctx.services, ctx.request),
    );
    routes.add(
      'completeHubWelcome',
      { body: completeHubWelcomeRequestSchema, response: sessionSchema, rateLimit: HUB_WELCOME_LIMIT },
      ({ body, ctx }) => completeHubWelcome(ctx.services, ctx.request, body),
    );
  },
  http(app, services) {
    // The remote (hub API 2.1) calls this app's own routes in-process, and its realtime relay dials this app's own
    // socket on loopback once it listens (./remote.ts, ./events.ts).
    registerLocalApi(services, app);
    // P.9: a project made here (by any route) sends the project set to the hub at once (./projects-kick.ts).
    kickProjectSetOnChange(app, services);
    // P.17: `recall_memory` reads the linked hub's memory through the signed `POST /app/memory/read`.
    plantHubMemoryReader();
    // 2.3: a hub card's outcome reaches its session's next turn (./hub-tools/notes.ts).
    plantHubNotes();
    // The agent's web search may go through the hub's own search tool (Settings › Governance › Web search).
    plantHubSearch();
    app.addHook('onListen', () => {
      const address = app.server.address();
      if (address !== null && typeof address === 'object') {
        registerListenAddress(services, `http://127.0.0.1:${String(address.port)}`);
      }
    });
    app.addHook('onReady', async () => {
      // A link stored by an earlier launch dials out again (the key is opened from the vault-derived key).
      // 2.3: the `autohub` tools follow the stored link until the first handshake (./hub-tools/offer.ts).
      await loadHubToolsOffer(services);
      // 2.8: "Open this app inside AutoHUB" decides the first handshake's offer (./hosted-ui.ts).
      await loadHostedUi(services);
      const links = await listLinks(services.db);
      // Accounts phase 4b: every paired hub's link dials out again, each with its own runner.
      for (const link of links) runnerFor(services, link.id).start();
      if (links.length > 0) {
        // P.9, P.14: a publish a relaunch cut short, and an import still being fetched, are picked up again.
        void resumeMoves(services).catch((error: unknown) => {
          services.log.warn({ err: error }, 'app-link: resuming the hub moves failed');
        });
        // P.6/P.7: handed-off work a relaunch cut short is checked and reported (./work.ts).
        void workDriverFor(services)
          .resume()
          .catch((error: unknown) => {
            services.log.warn({ err: error }, 'app-link: resuming handed-off work failed');
          });
      }
    });
    app.addHook('preClose', async () => {
      await workDriverFor(services).stop();
      await Promise.all(runnersOf(services).map((runner) => runner.stop()));
      closeHostedUi(services);
      for (const relay of relaysOf(services)) relay.close();
      // P.10: every test run's game server stops with the app (every link's).
      await Promise.all(gameServerLinksOf(services).map((link) => link.shutdown()));
      registerListenAddress(services, null);
    });
  },
});
