/**
 * The session ops of the remote (hub API 2.1, P.4): start, steer and stop a session, and hand a hub task to a new
 * one. Each goes through the app's own Code API as the local person (../remote.ts), so it is exactly what the
 * person's own Code tab does, at the mode the hub asks for (no remote ceiling for permitted people, Q10). A turn
 * started here is relayed at once to the subscriptions of its session (../events.ts).
 *
 * 2.2 (`turnOptions`): a turn carries the model (or `auto`), effort and context the hub asked for, into the same
 * `SendCodeMessageRequest` fields the person's composer fills; a link that did not agree the capability sends none
 * (they are dropped here), so its turns run exactly as before.
 */
import { randomUUID } from 'node:crypto';
import type {
  AppLinkActor,
  AppLinkHandoffResult,
  AppLinkHandoffTask,
  AppLinkJson,
  AppLinkPermissionMode,
  AppLinkSessionStarted,
  AppLinkSessionStopped,
  AppLinkTurnOptions,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';
import type { AppServices } from '../../../core/module.ts';
import { sessionReplies, turnEvents, type EventRelay } from '../events.ts';
import { assertVisible, localApi, okOrRefuse, projectOfSession, refuse } from '../remote.ts';
import { handoffOf, recordHandoff, recordTurn } from './store.ts';

const typeOf = (event: AppLinkJson): unknown => (event as { type?: unknown } | null)?.type;

/** The project of a session the hub may reach, or `not_found`. */
async function visibleSession(services: AppServices, sessionId: string): Promise<string> {
  const projectId = await projectOfSession(services, sessionId);
  if (projectId === null) throw refuse('not_found', 'no such session');
  await assertVisible(services, [projectId]);
  return projectId;
}

/**
 * Starts a turn: the reply is opened through the Code API with the turn's id, and answered once the API says the
 * turn exists (`message.created`); the rest of its events are read on in the background (the subscriptions read
 * them again by re-attaching, from their own offsets).
 */
export async function steer(
  services: AppServices,
  relay: EventRelay,
  request: {
    readonly sessionId: string;
    readonly content: string;
    readonly messageId?: string;
    readonly options?: AppLinkTurnOptions;
  },
): Promise<AppLinkSessionStarted> {
  const projectId = await visibleSession(services, request.sessionId);
  if (request.content.trim() === '') throw refuse('invalid', 'say what the session should do');
  const turnId = request.messageId ?? randomUUID();
  const events = turnEvents(services, request.sessionId, turnId, 0, new AbortController().signal, {
    content: request.content,
    ...(request.options === undefined || !relay.agreed('turnOptions') ? {} : { options: request.options }),
  });
  for (;;) {
    const next = await events.next();
    if (next.done === true) throw refuse('failed', 'the turn ended before it started');
    const type = typeOf(next.value);
    if (type === 'message.error') {
      const error = (next.value as { error?: { code?: unknown; message?: unknown } }).error;
      throw refuse(
        typeof error?.code === 'string' ? error.code : 'failed',
        typeof error?.message === 'string' ? error.message : 'the turn could not start',
      );
    }
    if (type === 'message.created') break;
  }
  await recordTurn(
    services.db,
    { runKey: turnId, sessionId: request.sessionId, projectId },
    services.now(),
    relay.linkId,
  );
  relay.turnStarted(request.sessionId, turnId);
  void (async () => {
    for await (const event of events) if (typeOf(event) === 'message.error') break;
  })().catch((error: unknown) => {
    services.log.info({ err: error, turnId }, 'app-link: a steered turn stopped being read');
  });
  return { sessionId: request.sessionId, projectId, messageId: turnId };
}

export async function startSession(
  services: AppServices,
  relay: EventRelay,
  request: {
    readonly projectId: string;
    readonly title?: string;
    readonly permissionMode?: AppLinkPermissionMode;
    readonly prompt?: string;
    readonly options?: AppLinkTurnOptions;
  },
): Promise<AppLinkSessionStarted> {
  await assertVisible(services, [request.projectId]);
  const session = okOrRefuse(
    await localApi(services, {
      method: 'POST',
      path: `/v1/code/projects/${encodeURIComponent(request.projectId)}/sessions`,
      body: {
        toolHost: 'server',
        ...(request.title === undefined ? {} : { title: request.title }),
        ...(request.permissionMode === undefined ? {} : { permissionMode: request.permissionMode }),
      },
    }),
  ) as { id?: unknown };
  if (typeof session.id !== 'string') throw refuse('failed', 'the session was not started');
  if (request.prompt === undefined || request.prompt.trim() === '') {
    return { sessionId: session.id, projectId: request.projectId, messageId: null };
  }
  return steer(services, relay, {
    sessionId: session.id,
    content: request.prompt,
    ...(request.options === undefined ? {} : { options: request.options }),
  });
}

/**
 * Stops a turn (default: the one running, whoever started it, the hub or the person on this computer): it ends at its
 * next step boundary, as Stop on the Code tab does. With none running, nothing is stopped (`messageId: null`).
 */
export async function stopSession(
  services: AppServices,
  request: { readonly sessionId: string; readonly messageId?: string },
): Promise<AppLinkSessionStopped> {
  await visibleSession(services, request.sessionId);
  const turnId =
    request.messageId ??
    (await sessionReplies(services, request.sessionId)).filter((reply) => reply.running).at(-1)?.replyId ??
    null;
  if (turnId === null) return { sessionId: request.sessionId, messageId: null };
  okOrRefuse(
    await localApi(services, {
      method: 'POST',
      path: `/v1/code/sessions/${encodeURIComponent(request.sessionId)}/messages/${encodeURIComponent(turnId)}/cancel`,
    }),
  );
  return { sessionId: request.sessionId, messageId: turnId };
}

/** The first prompt of a handed-off task: what the hub task says, and where it came from. */
export function handoffPrompt(task: AppLinkHandoffTask, actor: AppLinkActor | null): string {
  const lines = [`A task handed off from the hub${actor === null ? '' : ` by ${actor.displayName}`}: ${task.title}`];
  if (task.description !== undefined && task.description.trim() !== '') lines.push('', task.description.trim());
  if (task.acceptance !== undefined && task.acceptance.trim() !== '') {
    lines.push('', 'Definition of done (a verifier checks it when you say you are done):', task.acceptance.trim());
  }
  if (task.url !== undefined) lines.push('', `The task at the hub: ${task.url}`);
  lines.push('', 'Work on it in this project. Say when it is done, or what blocks it.');
  return lines.join('\n');
}

/** One handoff at a time per hub task of a link (asking twice at once must not start two sessions). */
const HANDOFFS = new Map<string, Promise<AppLinkHandoffResult>>();

export function handOff(
  services: AppServices,
  relay: EventRelay,
  request: {
    readonly projectId: string;
    readonly task: AppLinkHandoffTask;
    readonly permissionMode?: AppLinkPermissionMode;
  },
  actor: AppLinkActor | null,
): Promise<AppLinkHandoffResult> {
  const key = request.task.hubTaskId;
  // Accounts phase 4b: a task id is its hub's; two hubs' same id are two tasks.
  const once = `${relay.linkId}\n${key}`;
  const running = HANDOFFS.get(once);
  if (running !== undefined) return running;
  const work = (async (): Promise<AppLinkHandoffResult> => {
    await assertVisible(services, [request.projectId]);
    if (request.task.title.trim() === '') throw refuse('invalid', 'the task has no title');
    const existing = await handoffOf(services.db, key, relay.linkId);
    if (existing !== null) {
      await assertVisible(services, [existing.projectId]);
      return { ...existing, existing: true };
    }
    const started = await startSession(services, relay, {
      projectId: request.projectId,
      title: request.task.title.slice(0, 200),
      ...(request.permissionMode === undefined ? {} : { permissionMode: request.permissionMode }),
      prompt: handoffPrompt(request.task, actor),
    });
    const messageId = started.messageId ?? '';
    await recordHandoff(
      services.db,
      {
        hubTaskId: key,
        projectId: request.projectId,
        sessionId: started.sessionId,
        messageId,
        title: request.task.title,
      },
      actor?.subject ?? 'hub',
      services.now(),
      relay.linkId,
    );
    return { hubTaskId: key, projectId: request.projectId, sessionId: started.sessionId, messageId, existing: false };
  })().finally(() => HANDOFFS.delete(once));
  HANDOFFS.set(once, work);
  return work;
}
