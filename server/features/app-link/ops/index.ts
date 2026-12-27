/**
 * The hub's requests, answered (hub API 2.0's three ops and 2.1's remote, ../../../../packages/sdk/src/hub/app-link/
 * remote.ts): one dispatcher, so every op passes the same rules on the way out — the hidden-project rule, the secret
 * check, and the hub's actor in the log. An op this app does not know answers `unsupported` (so does every remote op
 * when the remote is switched off: the proof's negative control).
 */
import {
  APP_LINK_REMOTE_OPS,
  isAppLinkMoveOp,
  isAppLinkRemoteOp,
  type AppLinkActor,
  type AppLinkDownFrame,
  type AppLinkJson,
  type AppLinkUpItem,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppServices } from '../../../core/module.ts';
import { answerHubRecall } from '../../memory/hub-bridge.ts';
import type { EventRelay } from '../events.ts';
import { visibleProjects } from '../projects.ts';
import {
  apiCall,
  assertVisible,
  hiddenProjects,
  localApi,
  okOrRefuse,
  refuse,
  RemoteRefusal,
  withoutHidden,
  withoutSecrets,
} from '../remote.ts';
import { isPrimaryLink } from '../repo.ts';
import { appLinkSeams } from '../seams.ts';
import { trackHandedOffWork } from '../work.ts';
import { answerMoveOp } from '../transfers/ops.ts';
import { answerGameServerOp } from './game-server.ts';
import { answerHubWorkersOp } from './hub-workers.ts';
import { answerHubToolsOp } from '../hub-tools/down-ops.ts';
import { remoteRequestSchema, type RemoteRequestInput } from './schemas.ts';
import { handOff, startSession, steer, stopSession } from './sessions.ts';
import { terminalAction } from './terminals.ts';
import { moveLinkedProject } from '../../project-folders/move.ts';
import { linkedJobOf, linkJob, unlinkJob } from './store.ts';

type RequestFrame = Extract<AppLinkDownFrame, { type: 'request' }>;

/** Every op this app answers (2.0's three, then the remote's). */
const KNOWN_OPS: readonly string[] = ['ping', 'projects.list', 'projects.get', 'memory.recall', ...APP_LINK_REMOTE_OPS];

const TERMINALS = /^\/v1\/code\/projects\/([^/]+)\/(?:terminals|test-runs)$/;

/** 2.2 (`turnOptions`): a session op's model (or `auto`), effort and context, when it carries any. */
function turnOptionsOf(request: Extract<RemoteRequestInput, { op: 'sessions.start' | 'sessions.steer' }>) {
  const options = {
    ...(request.modelId === undefined ? {} : { modelId: request.modelId }),
    ...(request.effort === undefined ? {} : { effort: request.effort }),
    ...(request.context === undefined
      ? {}
      : {
          context: {
            ...(request.context.openFiles === undefined ? {} : { openFiles: request.context.openFiles }),
            ...(request.context.selection === undefined ? {} : { selection: request.context.selection }),
          },
        }),
  };
  return Object.keys(options).length === 0 ? {} : { options };
}

/** What the hub may know of a value (hidden projects out, secret values scrubbed). */
async function safe(services: AppServices, value: AppLinkJson, projectIds: readonly string[] = []) {
  return withoutSecrets(services, withoutHidden(value, await hiddenProjects(services)), projectIds);
}

async function run(
  services: AppServices,
  relay: EventRelay,
  request: RemoteRequestInput,
  actor: AppLinkActor | null,
): Promise<AppLinkJson> {
  switch (request.op) {
    case 'ping':
      return 'pong';
    case 'projects.list':
      return (await visibleProjects(services.db, relay.linkId)) as unknown as AppLinkJson;
    case 'projects.get': {
      const project = (await visibleProjects(services.db, relay.linkId)).find(
        (entry) => entry.id === request.projectId,
      );
      if (project === undefined) throw refuse('not_found', 'no such project');
      return project as unknown as AppLinkJson;
    }
    case 'memory.recall': {
      // P.17: only the app person's notes over the projects the hub may reach (../../memory/hub-bridge.ts).
      const reach = (await visibleProjects(services.db, relay.linkId)).map((project) => project.id);
      const answer = await answerHubRecall(
        services,
        {
          query: request.query,
          ...(request.projectId === undefined ? {} : { projectId: request.projectId }),
          ...(request.limit === undefined ? {} : { limit: request.limit }),
        },
        reach,
      );
      return answer as unknown as AppLinkJson;
    }
    case 'api.call': {
      const answer = await apiCall(
        services,
        {
          method: request.method,
          path: request.path,
          ...(request.query === undefined ? {} : { query: request.query }),
          ...(request.body === undefined ? {} : { body: request.body as AppLinkJson }),
        },
        actor,
        relay.linkId,
      );
      // A terminal or a test run started through the link: its live output belongs to its project's feed.
      const project = TERMINALS.exec(request.path)?.[1];
      const streamId = (answer.body as { id?: unknown } | null)?.id;
      if (request.method === 'POST' && project !== undefined && typeof streamId === 'string' && answer.status < 300) {
        relay.noteStream(decodeURIComponent(project), streamId);
      }
      return answer;
    }
    case 'events.subscribe':
      return (await relay.subscribe({
        subscriptionId: request.subscriptionId,
        topic: request.topic,
        ...(request.after === undefined ? {} : { after: request.after }),
        ...(request.afterSeq === undefined ? {} : { afterSeq: request.afterSeq }),
        ...(request.fromTurn === undefined ? {} : { fromTurn: request.fromTurn }),
      })) as unknown as AppLinkJson;
    case 'events.unsubscribe':
      return { subscriptionId: request.subscriptionId, ended: relay.unsubscribe(request.subscriptionId) };
    case 'machines.list':
      return safe(services, okOrRefuse(await localApi(services, { method: 'GET', path: '/v1/machines' })));
    case 'testRuns.get': {
      await assertVisible(services, [request.projectId]);
      const path = `/v1/code/projects/${encodeURIComponent(request.projectId)}/test-runs/${encodeURIComponent(request.runId)}`;
      relay.noteStream(request.projectId, request.runId);
      return safe(services, okOrRefuse(await localApi(services, { method: 'GET', path })), [request.projectId]);
    }
    case 'sessions.start':
      return (await startSession(services, relay, {
        projectId: request.projectId,
        ...(request.title === undefined ? {} : { title: request.title }),
        ...(request.permissionMode === undefined ? {} : { permissionMode: request.permissionMode }),
        ...(request.prompt === undefined ? {} : { prompt: request.prompt }),
        ...turnOptionsOf(request),
      })) as unknown as AppLinkJson;
    case 'sessions.steer':
      return (await steer(services, relay, {
        sessionId: request.sessionId,
        content: request.content,
        ...(request.messageId === undefined ? {} : { messageId: request.messageId }),
        ...turnOptionsOf(request),
      })) as unknown as AppLinkJson;
    case 'sessions.stop':
      return (await stopSession(services, {
        sessionId: request.sessionId,
        ...(request.messageId === undefined ? {} : { messageId: request.messageId }),
      })) as unknown as AppLinkJson;
    case 'tasks.handoff': {
      const task = {
        hubTaskId: request.task.hubTaskId,
        title: request.task.title,
        ...(request.task.description === undefined ? {} : { description: request.task.description }),
        ...(request.task.url === undefined ? {} : { url: request.task.url }),
        ...(request.task.workId === undefined ? {} : { workId: request.task.workId }),
        ...(request.task.acceptance === undefined ? {} : { acceptance: request.task.acceptance }),
        ...(request.task.maxAttempts === undefined ? {} : { maxAttempts: request.task.maxAttempts }),
      };
      const handed = await handOff(
        services,
        relay,
        {
          projectId: request.projectId,
          task,
          ...(request.permissionMode === undefined ? {} : { permissionMode: request.permissionMode }),
        },
        actor,
      );
      // P.6/P.7: the work is checked when the turn ends and reported back (../work.ts).
      await trackHandedOffWork(services, relay, task, handed);
      return handed as unknown as AppLinkJson;
    }
    case 'projects.linkJob': {
      await assertVisible(services, [request.projectId]);
      okOrRefuse(
        await localApi(services, { method: 'GET', path: `/v1/code/projects/${encodeURIComponent(request.projectId)}` }),
      );
      // This hub's job for the project (another hub's job for it stays).
      const job = await linkJob(services.db, request, actor?.subject ?? 'hub', services.now(), relay.linkId);
      // A project made for AutoHUB lives under `AutoHUB/` (L.14): moved now when nothing of it is answering, otherwise
      // at the next start (../../project-folders/move.ts). A failed move never undoes the link.
      await moveLinkedProject(services, request.projectId).catch((error: unknown) => {
        services.log.warn(
          { err: error, projectId: request.projectId },
          'app-link: the linked project stayed in its folder',
        );
      });
      return job as unknown as AppLinkJson;
    }
    case 'projects.unlinkJob': {
      // P.5: the hub unlinked the job. A stale unlink (another job named) never drops a newer link.
      await assertVisible(services, [request.projectId]);
      // Only this hub's own job: another hub's job for the project is never dropped from here.
      const held = await linkedJobOf(services.db, request.projectId, relay.linkId);
      const matches =
        held !== null && (request.launchSiteJobId === undefined || held.launchSiteJobId === request.launchSiteJobId);
      const unlinked = matches ? await unlinkJob(services.db, request.projectId, relay.linkId) : null;
      return { projectId: request.projectId, unlinked } as unknown as AppLinkJson;
    }
    case 'terminals.input':
    case 'terminals.resize':
      // 2.2 (`terminalInput`): only a terminal opened through the link (./terminals.ts).
      return (await terminalAction(services, relay, request)) as unknown as AppLinkJson;
  }
}

/** Answers one request frame as the `reply` item to send up. */
export async function answerRequest(
  services: AppServices,
  relay: EventRelay,
  frame: RequestFrame,
): Promise<AppLinkUpItem> {
  const { requestId, actor } = frame;
  const op = (frame.request as { op?: unknown }).op;
  const refused = (code: string, message: string): AppLinkUpItem => ({
    type: 'reply',
    requestId,
    ok: false,
    error: { code, message },
  });
  if (typeof op !== 'string') return refused('invalid', 'the request names no op');
  // Accounts phase 4b: while publishes and hub imports are the primary link's only (../seams.ts › primaryOnly:
  // another link never offers them), a move op from another hub is refused before it is read.
  if (
    isAppLinkMoveOp(op) &&
    appLinkSeams.primaryOnly().has('transfers') &&
    !(await isPrimaryLink(services.db, relay.linkId))
  )
    return refused('unsupported', 'this app takes publishes and imports from its first AutoHUB only');
  // P.9, P.14: builds.publish, imports.fromHub, each its hub's (the link the frame came on).
  const move = await answerMoveOp(services, frame, relay.linkId);
  if (move !== null) return move;
  // P.10: a test run's game server (./game-server.ts), the link's own.
  const game = await answerGameServerOp(services, frame, relay.linkId);
  if (game !== null) return game;
  // Hub-linked workers (./hub-workers.ts): the primary link's only (../hosted-ui.ts).
  const workers = await answerHubWorkersOp(services, frame, relay.linkId);
  if (workers !== null) return workers;
  // 2.3: a hub door's decision on a card of this hub's (../hub-tools/).
  const hubTools = await answerHubToolsOp(services, frame, relay.linkId);
  if (hubTools !== null) return hubTools;
  if (!KNOWN_OPS.includes(op)) return refused('unsupported', `this app does not know the op ${op}`);
  if (isAppLinkRemoteOp(op) && !appLinkSeams.remoteOps())
    return refused('unsupported', `this app does not offer ${op}`);
  const parsed = remoteRequestSchema.safeParse(frame.request);
  if (!parsed.success) return refused('invalid', parsed.error.issues[0]?.message ?? 'the request is malformed');
  try {
    const result = await run(services, relay, parsed.data, actor);
    return { type: 'reply', requestId, ok: true, result: await withoutSecrets(services, result) };
  } catch (error) {
    if (error instanceof RemoteRefusal) return { type: 'reply', requestId, ok: false, error: error.body };
    services.log.warn({ err: error, op }, 'app-link: a hub request failed');
    return refused('failed', error instanceof Error ? error.message : 'the request failed');
  }
}
