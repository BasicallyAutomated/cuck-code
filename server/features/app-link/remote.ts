/**
 * The link as a full remote (hub API 2.1, P.3 and P.4; docs/architecture/app-link.md § The remote): the hub's
 * requests reach this app's own Code API, in-process (`app.inject`), AS THE APP'S LOCAL PERSON — the same handlers,
 * the same checks and the same ceilings as the person's own screen, with no remote ceiling below them
 * (2026-11-17 Q10; who at the hub may ask is the hub's own permission set, P.24). Three rules hold on every answer:
 *
 *  1. HIDDEN projects are not there. A request naming one (its path, its `projectId`, a session or run of one) is
 *     `not_found` before it runs, and an answer that carries one has it left out (a list) or is `not_found` itself.
 *  2. SECRET VALUES never go up. Every answer is scrubbed of the values the app holds (the project's secrets in
 *     scope, and every value this process has resolved, as `[secret:NAME]`), then checked by `findSecretValue`; an
 *     answer that still looks like it holds one is refused (`secret-withheld`), never sent.
 *  3. The LINK ITSELF is not reachable from the hub: `/v1/app-link…` (pairing, unlinking, which projects are hidden)
 *     and `/v1/app-links…` (accounts phase 4b: every link's status, unlinking or switching one by id) are
 *     `forbidden`, so the hub can never unhide a project, swap the key, read another hub's link or unpair it.
 *
 * The hub's actor (who asked there) is logged with every call. Each rule is a seam (./seams.ts) so the proof can
 * weaken exactly one.
 */
import type { FastifyInstance } from 'fastify';
import {
  findSecretValue,
  type AppLinkActor,
  type AppLinkApiMethod,
  type AppLinkErrorBody,
  type AppLinkJson,
} from '../../../packages/sdk/src/hub/app-link/index.ts';
import { ENDPOINTS } from '../../../src/api/contract/index.ts';
import { HELD_SECRETS, scrubDeep } from '../../core/secrets/redact.ts';
import type { AppServices } from '../../core/module.ts';
import { localPrincipal } from '../auth/local.ts';
import { scrubResult } from '../project-secrets/tool-host.ts';
import { secretEnvFor } from '../project-secrets/resolver.ts';
import { hubCallHeaders } from './hub-calls.ts';
import { appLinkDb } from './repo.ts';
import { appLinkSeams } from './seams.ts';

/** A refusal of a remote op, answered as the reply's error. */
export class RemoteRefusal extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
  get body(): AppLinkErrorBody {
    return { code: this.code, message: this.message };
  }
}

export const refuse = (code: string, message: string): RemoteRefusal => new RemoteRefusal(code, message);
const hiddenRefusal = () => refuse('not_found', 'no such project');

const APPS = new WeakMap<AppServices, FastifyInstance>();
const ADDRESSES = new WeakMap<AppServices, string>();

/** The module's `http` hook hands the app over: the remote calls its own routes in-process. */
export function registerLocalApi(services: AppServices, app: FastifyInstance): void {
  APPS.set(services, app);
}

/** Once listening: the loopback address the realtime relay dials (./events.ts). */
export function registerListenAddress(services: AppServices, url: string | null): void {
  if (url === null) ADDRESSES.delete(services);
  else ADDRESSES.set(services, url);
}

/** The app's Fastify instance (the remote's in-process calls go through it). */
export function appFor(services: AppServices): FastifyInstance {
  const app = APPS.get(services);
  if (app === undefined) throw refuse('unsupported', 'the app is not serving its API');
  return app;
}

export const listenAddressOf = (services: AppServices): string | null => ADDRESSES.get(services) ?? null;

export interface LocalApiRequest {
  readonly method: AppLinkApiMethod;
  readonly path: string;
  readonly query?: Readonly<Record<string, string>>;
  readonly body?: AppLinkJson;
}

export interface LocalApiAnswer {
  readonly status: number;
  readonly body: AppLinkJson;
}

/** The headers the local guard takes from the app's own person (server/features/auth/local.ts). */
export function localHeaders(services: AppServices): Record<string, string> {
  const token = services.config.LOCAL_TOKEN;
  return { host: '127.0.0.1', ...(token === undefined ? {} : { authorization: `Bearer ${token}` }) };
}

export const urlOf = (path: string, query: Readonly<Record<string, string>> = {}): string => {
  const search = new URLSearchParams(query).toString();
  return search === '' ? path : `${path}?${search}`;
};

/**
 * One call of the app's own Code API, in-process, as the local person (no hidden-project or secret rules), for the
 * hub of the link `linkId` (its rate bucket; the first link's when none).
 */
export async function localApi(
  services: AppServices,
  request: LocalApiRequest,
  linkId?: string,
): Promise<LocalApiAnswer> {
  // A hub call (./hub-calls.ts): it runs at the mode the hub asked (P.18), never above the machine's own settings.
  const response = await appFor(services).inject({
    method: request.method,
    url: urlOf(request.path, request.query),
    headers: { ...localHeaders(services), ...hubCallHeaders(linkId) },
    ...(request.body === undefined ? {} : { payload: request.body as Record<string, unknown> }),
  });
  let body: AppLinkJson = null;
  if (response.body !== '') {
    try {
      body = JSON.parse(response.body) as AppLinkJson;
    } catch {
      body = response.body;
    }
  }
  return { status: response.statusCode, body };
}

/** A Code API answer that is not 2xx as a refusal with the API's own code. */
export function okOrRefuse(answer: LocalApiAnswer): AppLinkJson {
  if (answer.status >= 200 && answer.status < 300) return answer.body;
  const error = (answer.body as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  throw refuse(
    typeof error?.code === 'string' ? error.code : `http_${String(answer.status)}`,
    typeof error?.message === 'string' ? error.message : 'the request failed',
  );
}

// ── rule 1: hidden projects ─────────────────────────────────────────────────────────────────────────────────

/** The projects the person hid (read fresh for every call: a hide applies at once). */
export async function hiddenProjects(services: AppServices): Promise<ReadonlySet<string>> {
  const rows = await appLinkDb(services.db).selectFrom('app_link_hidden_projects').select('project_id').execute();
  return new Set(rows.map((row) => row.project_id));
}

const PROJECT_PATH = /^\/v1\/code\/projects\/([^/]+)/;
const SESSION_PATH = /^\/v1\/code\/sessions\/([^/]+)/;

/** The project a session belongs to, through the session's own endpoint (null: no such session). */
export async function projectOfSession(services: AppServices, sessionId: string): Promise<string | null> {
  const answer = await localApi(services, {
    method: 'GET',
    path: `/v1/code/sessions/${encodeURIComponent(sessionId)}`,
  });
  const projectId = (answer.body as { projectId?: unknown } | null)?.projectId;
  return answer.status === 200 && typeof projectId === 'string' ? projectId : null;
}

/** Every `projectId` named in a JSON value (a query or a body). */
function namedProjects(value: AppLinkJson | undefined, into: Set<string>): void {
  if (value === null || value === undefined || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value as readonly AppLinkJson[]) namedProjects(item, into);
    return;
  }
  for (const [key, item] of Object.entries(value as Readonly<Record<string, AppLinkJson>>)) {
    if ((key === 'projectId' || key === 'project_id') && typeof item === 'string') into.add(item);
    else namedProjects(item, into);
  }
}

/** The projects a request names (its path, its query and body, the project of a session it names). */
export async function projectsOfRequest(services: AppServices, request: LocalApiRequest): Promise<Set<string>> {
  const named = new Set<string>();
  const project = PROJECT_PATH.exec(request.path)?.[1];
  if (project !== undefined) named.add(decodeURIComponent(project));
  const session = SESSION_PATH.exec(request.path)?.[1];
  if (session !== undefined) {
    const owner = await projectOfSession(services, decodeURIComponent(session));
    if (owner !== null) named.add(owner);
  }
  namedProjects(request.query, named);
  namedProjects(request.body, named);
  return named;
}

/** Refuses (`not_found`) when anything in `projectIds` is hidden. */
export async function assertVisible(services: AppServices, projectIds: Iterable<string>): Promise<void> {
  if (!appLinkSeams.guardRemoteHidden()) return;
  const hidden = await hiddenProjects(services);
  for (const id of projectIds) if (hidden.has(id)) throw hiddenRefusal();
}

const isHiddenThing = (value: AppLinkJson, hidden: ReadonlySet<string>): boolean => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Readonly<Record<string, AppLinkJson>>;
  const id = record['id'];
  const projectId = record['projectId'];
  return (typeof id === 'string' && hidden.has(id)) || (typeof projectId === 'string' && hidden.has(projectId));
};

/** Leaves every hidden project (and anything of one) out of an answer; the answer itself being one is `not_found`. */
export function withoutHidden(value: AppLinkJson, hidden: ReadonlySet<string>): AppLinkJson {
  if (!appLinkSeams.guardRemoteHidden() || hidden.size === 0) return value;
  if (isHiddenThing(value, hidden)) throw hiddenRefusal();
  const walk = (item: AppLinkJson): AppLinkJson => {
    if (item === null || typeof item !== 'object') return item;
    if (Array.isArray(item)) {
      return (item as readonly AppLinkJson[]).filter((entry) => !isHiddenThing(entry, hidden)).map(walk);
    }
    return Object.fromEntries(
      Object.entries(item as Readonly<Record<string, AppLinkJson>>).map(([key, inner]) => [
        key,
        isHiddenThing(inner, hidden) ? null : walk(inner),
      ]),
    );
  };
  return walk(value);
}

// ── rule 2: secret values ───────────────────────────────────────────────────────────────────────────────────

/** Every `projectId`/`id` of a project in an answer (whose secrets must be scrubbed from it). */
function projectsInAnswer(value: AppLinkJson, known: ReadonlySet<string>, into: Set<string>): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value as readonly AppLinkJson[]) projectsInAnswer(item, known, into);
    return;
  }
  for (const [key, item] of Object.entries(value as Readonly<Record<string, AppLinkJson>>)) {
    if (key === 'projectId' && typeof item === 'string') into.add(item);
    else if (key === 'id' && typeof item === 'string' && known.has(item)) into.add(item);
    else projectsInAnswer(item, known, into);
  }
}

/** Turns an answer or an event into what may go up: secret values replaced by markers, then checked. */
export type SecretScrubber = (value: AppLinkJson) => Promise<AppLinkJson>;

/**
 * A scrubber for answers about `projectIds` (and any project an answer names): every secret value the app holds
 * replaced by its marker (the secrets in scope of each project, plus every value this process resolved), then
 * `findSecretValue`'s check. The project registries are read once per scrubber (an event relay keeps one for a
 * while; a single answer makes its own).
 */
export function secretScrubber(services: AppServices, projectIds: Iterable<string> = []): SecretScrubber {
  const registries = new Map<string, Awaited<ReturnType<ReturnType<typeof secretEnvFor>['redactor']>>>();
  const base = new Set(projectIds);
  return async (value) => {
    if (!appLinkSeams.withholdSecrets()) return value;
    const all = new Set(
      (await appLinkDb(services.db).selectFrom('code_projects').select('id').execute()).map((row) => row.id),
    );
    const projects = new Set(base);
    projectsInAnswer(value, all, projects);
    let out = value;
    for (const projectId of projects) {
      if (!all.has(projectId)) continue;
      let registry = registries.get(projectId);
      if (registry === undefined) {
        const principal = await localPrincipal(services.db, services.now());
        registry = await secretEnvFor(services, principal, projectId).redactor();
        registries.set(projectId, registry);
      }
      out = scrubResult(out, registry);
    }
    out = scrubDeep(out, HELD_SECRETS) as AppLinkJson;
    const leak = findSecretValue(out);
    if (leak !== null) throw refuse('secret-withheld', `the answer held a secret value (${leak}); nothing was sent`);
    return out;
  };
}

/** One answer through a fresh scrubber. */
export const withoutSecrets = (services: AppServices, value: AppLinkJson, projectIds: Iterable<string> = []) =>
  secretScrubber(services, projectIds)(value);

// ── api.call ─────────────────────────────────────────────────────────────────────────────────────────────────

const PATH_OK = /^\/v1\/[A-Za-z0-9._~:@!$&'()*+,;=%/-]*$/;

/** The endpoint a method and path name, from the contract (null: none: the route answers for itself). */
function endpointOf(method: string, path: string): { kind: string } | null {
  for (const endpoint of Object.values(ENDPOINTS)) {
    if (endpoint.method !== method) continue;
    const pattern = new RegExp(`^${endpoint.path.replace(/:[A-Za-z]+/g, '[^/]+')}$`);
    if (pattern.test(path)) return endpoint;
  }
  return null;
}

/** The link's own routes (rule 3): `/v1/app-link`, `/v1/app-links` and everything under them. */
const LINK_PATH = /^\/v1\/app-links?(?:\/|$)/;

/**
 * `api.call`: one Code API call as the local person, under the three rules, for the hub of the link `linkId`;
 * logged with the hub's actor and its link.
 */
export async function apiCall(
  services: AppServices,
  request: LocalApiRequest,
  actor: AppLinkActor | null,
  linkId?: string,
): Promise<{ status: number; body: AppLinkJson }> {
  if (!PATH_OK.test(request.path) || request.path.split('/').some((part) => part === '..' || part === '.')) {
    throw refuse('invalid', 'the path must be a plain /v1/ path with no query string');
  }
  const guarded = appLinkSeams.guardLinkRoutes()
    ? LINK_PATH.test(request.path)
    : request.path === '/v1/app-link' || request.path.startsWith('/v1/app-link/');
  if (guarded) {
    throw refuse('forbidden', 'the link itself is changed only on this computer');
  }
  if (request.path === '/v1/realtime') throw refuse('unsupported', 'use events.subscribe for realtime events');
  if (endpointOf(request.method, request.path)?.kind === 'stream') {
    throw refuse('unsupported', 'a streaming endpoint: use sessions.steer and events.subscribe');
  }
  // A read at debug, a change at info: the hub reads a running session every few seconds, which put 31,197 lines
  // (6.9 MB) in the log in about an hour (overnight 2026-11-19).
  const level = request.method === 'GET' ? 'debug' : 'info';
  services.log[level](
    {
      hubActor: actor?.subject ?? null,
      hubActorName: actor?.displayName ?? null,
      linkId: linkId ?? null,
      method: request.method,
      path: request.path,
    },
    'app-link: the hub called the Code API',
  );
  const named = await projectsOfRequest(services, request);
  await assertVisible(services, named);
  const answer = await localApi(services, request, linkId);
  const hidden = await hiddenProjects(services);
  const visible = withoutHidden(answer.body, hidden);
  return { status: answer.status, body: await withoutSecrets(services, visible, named) };
}
