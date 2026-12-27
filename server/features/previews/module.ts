/**
 * The previews module (DESIGN § Hosting browser projects as Front Pages; ledger A2c.1, A2c.3–A2c.5). Its contract
 * (src/api/contract/previews.ts) is for signed-in people: set up a live preview, publish, roll back, compare, share,
 * and OPEN (which answers a short-lived capability URL). Its raw routes are where the project's code is served, on
 * the hub's own address, always under a CSP `sandbox` without `allow-same-origin` (./headers.ts):
 *
 *   /pv/<projectId>/                    a live preview's entry: a public share is let in, a password share asks
 *   /pv/<projectId>/c/<cap>/<path>      the dev server through the proxy (HTTP and WebSocket upgrades)
 *   /p/<pageId>/                        a published page's entry: the same, for the page's current version
 *   /p/<pageId>/c/<cap>/<path>          the version's files (HTML with the storage shim first in its head)
 *   /p/<pageId>/c/<cap>/__cc/storage    the storage shim's saves (PUT)
 *   /p/<pageId>/c/<cap>/ws              the page's ONE socket: its game server (./multiplayer.ts)
 *
 * Nothing on these routes reads a session: the page runs at an opaque origin and sends none (A0.6), and a request
 * that arrives with one is not treated as signed in. The capability is the only key, and it names its page (or
 * project) and its version.
 *
 * A deleted project's dev server and game servers are stopped, and their ports given back, before its rows go (the
 * `releaseProject` hook, PreviewService.releaseProject).
 *
 * Removing it: delete this folder and its line in server/features/index.ts; its tables stay until dropped.
 */
import type { IncomingMessage } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline, type Duplex, type Writable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  buildCheckSchema,
  choiceSetSchema,
  buildComparisonSchema,
  checkBuildRequestSchema,
  compareBuildsQuerySchema,
  livePreviewSchema,
  pickChoiceRequestSchema,
  previewOpenSchema,
  previewShareSchema,
  previewsDataSchema,
  publishBuildRequestSchema,
  publishedPageSchema,
  setBuildVersionRequestSchema,
  setLivePreviewRequestSchema,
  setMultiplayerRequestSchema,
  setPreviewShareRequestSchema,
} from '../../../src/api/worker/http/previews.ts';
import { HttpError } from '../../core/errors.ts';
import { requestClientKey } from '../../core/http/client-ip.ts';
import { signedIn } from '../../core/http/routes.ts';
import { defineModule, type AppServices, type ServerModule } from '../../core/module.ts';
import { removedAnswer } from '../code/project-rows.ts';
import { openForCode } from '../code/workspace.ts';
import { purgeOrphanPreviews, purgeProjectPreviews } from './purge.ts';
import { sandboxesOf } from '../sandboxes/module.ts';
import type { SandboxService } from '../sandboxes/service.ts';
import { TryLimiter } from './access.ts';
import { servedFile, staticTarget } from './bundle.ts';
import { ChoiceService } from './choices.ts';
import { landingLink } from './landing.ts';
import { LOCAL_RUNNER, openLoopback } from './local-live.ts';
import { safetyHeaders } from './headers.ts';
import { JoinRefused } from './multiplayer.ts';
import { PortRouter } from './port-socket.ts';
import { proxyHttp, proxyUpgrade, refuseUpgrade } from './proxy.ts';
import { PreviewService } from './service.ts';
import { injectFirst, parseStorage, shimScript, STORAGE_LIMIT } from './shim.ts';
import { liveAgentScript } from './live-agent.ts';
import { devServerHtml, filesPreviewTarget, pagesIndexHtml, projectPages } from './files-preview.ts';
import { folderOfProject } from '../project-folders/folder.ts';

const services = new WeakMap<AppServices, PreviewService>();
const choiceServices = new WeakMap<AppServices, ChoiceService>();

/** The choices of this app (undefined before the server is ready). */
export const choicesOf = (app: AppServices): ChoiceService | undefined => choiceServices.get(app);

/** The previews of this app (undefined before the server is ready, or without a sandboxes module). */
export const previewsOf = (app: AppServices): PreviewService | undefined => services.get(app);

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const CAP_PATH = new RegExp(`^/(pv|p)/(${UUID})/c/([A-Za-z0-9_.-]{8,1100})(/[^?#]*)?(\\?[^#]*)?$`);
/** Password guesses per address per 10 minutes. */
const passwordTries = new TryLimiter(10, 10 * 60_000);

function choices(app: AppServices): ChoiceService {
  const service = choiceServices.get(app);
  if (service === undefined) throw new HttpError('unavailable', 'Choices are not ready yet.');
  return service;
}

function previews(app: AppServices): PreviewService {
  const service = services.get(app);
  if (service === undefined) throw new HttpError('unavailable', 'Previews are not ready yet.');
  return service;
}

/**
 * What scripts/verify/previews.ts may swap, one rule at a time (its mutants); the shipped module swaps nothing.
 */
export interface PreviewsVariant {
  readonly Service?: new (app: AppServices, sandboxes: SandboxService) => PreviewService;
  /** The headers on a published page's files. */
  readonly pageHeaders?: typeof safetyHeaders;
  readonly upgradeProxy?: typeof proxyUpgrade;
  readonly Choices?: new (app: AppServices) => ChoiceService;
}

export const previewsModule = createPreviewsModule();

export function createPreviewsModule(variant: PreviewsVariant = {}): ServerModule {
  const Service = variant.Service ?? PreviewService;
  const pageHeaders = variant.pageHeaders ?? safetyHeaders;
  const upgradeProxy = variant.upgradeProxy ?? proxyUpgrade;
  const Choices = variant.Choices ?? ChoiceService;
  return defineModule({
    id: 'previews',
    migrations: new URL('./migrations/', import.meta.url),
    hooks: {
      // A project deleted (../code/projects-delete.ts): its dev server and game servers stop and give back their
      // ports before its rows go. Nothing of the hub's is let go of, so nothing is reported in the delete's answer.
      async releaseProject(projectId, app) {
        if (await previewsOf(app)?.releaseProject(projectId)) {
          app.log.info({ projectId }, 'previews: a deleted project’s preview servers were stopped');
        }
        // Its pages (bundles on disk too), their saved data, choices and the live preview's row go with it.
        return removedAnswer('previews', await purgeProjectPreviews(app, [projectId]));
      },
    },
    afterMigrate: purgeOrphanPreviews,
    routes(routes, app) {
      // SQLite has one connection: no request transaction, so a handler's reads on the app's own handle
      // never wait behind it (L.7).
      const local = { db: 'system' } as const;
      routes.add('getPreviews', { ...local, response: previewsDataSchema }, async ({ path, ctx }) => {
        await openForCode(ctx.db, app, signedIn(ctx), path.projectId, 'read');
        const service = previews(app);
        return {
          live: await service.liveOf(path.projectId, ctx.db),
          pages: await service.pagesOf(path.projectId, ctx.db),
        };
      });
      routes.add(
        'setLivePreview',
        { ...local, body: setLivePreviewRequestSchema, response: livePreviewSchema },
        async ({ path, body, ctx }) =>
          previews(app).setLive(ctx.db, signedIn(ctx), path.projectId, body.port, body.command),
      );
      routes.add('openLivePreview', { ...local, response: previewOpenSchema }, async ({ path, ctx }) =>
        previews(app).openLive(ctx.db, signedIn(ctx), path.projectId),
      );
      routes.add('stopLivePreview', { ...local, response: livePreviewSchema }, async ({ path, ctx }) =>
        previews(app).stopLive(ctx.db, signedIn(ctx), path.projectId),
      );
      routes.add('restartLivePreview', { ...local, response: livePreviewSchema }, async ({ path, ctx }) =>
        previews(app).restartLive(ctx.db, signedIn(ctx), path.projectId),
      );
      routes.add('openFilesPreview', { ...local, response: previewOpenSchema }, async ({ path, ctx }) =>
        previews(app).openFiles(ctx.db, signedIn(ctx), path.projectId),
      );
      routes.add(
        'checkBuild',
        { ...local, body: checkBuildRequestSchema, response: buildCheckSchema },
        async ({ path, body, ctx }) => previews(app).check(ctx.db, signedIn(ctx), path.projectId, body.dir),
      );
      routes.add(
        'publishBuild',
        { ...local, body: publishBuildRequestSchema, response: publishedPageSchema },
        async ({ path, body, ctx }) => previews(app).publish(ctx.db, signedIn(ctx), path.projectId, body),
      );
      routes.add(
        'setBuildVersion',
        { ...local, body: setBuildVersionRequestSchema, response: publishedPageSchema },
        async ({ path, body, ctx }) => previews(app).setVersion(ctx.db, signedIn(ctx), path.pageId, body.version),
      );
      routes.add(
        'compareBuilds',
        { ...local, query: compareBuildsQuerySchema, response: buildComparisonSchema },
        async ({ path, query, ctx }) => previews(app).compare(ctx.db, signedIn(ctx), path.pageId, query.from, query.to),
      );
      routes.add(
        'setPreviewShare',
        { ...local, body: setPreviewShareRequestSchema, response: previewShareSchema },
        async ({ body, ctx }) =>
          previews(app).setShare(ctx.db, signedIn(ctx), body.target, body.mode, body.people, body.password),
      );
      routes.add(
        'setMultiplayer',
        { ...local, body: setMultiplayerRequestSchema, response: publishedPageSchema },
        async ({ path, body, ctx }) => previews(app).setMultiplayer(ctx.db, signedIn(ctx), path.pageId, body.settings),
      );
      routes.add('openBuild', { ...local, response: previewOpenSchema }, async ({ path, ctx }) =>
        previews(app).openBuild(ctx.db, signedIn(ctx), path.pageId),
      );
      routes.add('getChoices', { ...local, response: choiceSetSchema }, async ({ path, ctx }) =>
        choices(app).get(ctx.db, signedIn(ctx), path.choiceId),
      );
      routes.add(
        'pickChoice',
        { ...local, body: pickChoiceRequestSchema, response: choiceSetSchema },
        async ({ path, body, ctx }) => choices(app).pick(ctx.db, signedIn(ctx), path.choiceId, body.optionId),
      );
    },
    http(fastify, app) {
      let ports: PortRouter | undefined;
      fastify.addHook('onReady', () => {
        const sandboxes = sandboxesOf(app);
        if (sandboxes === undefined) {
          return Promise.reject(new Error('the previews module needs the sandboxes module before it'));
        }
        ports = new PortRouter(sandboxes);
        const service = new Service(app, sandboxes);
        service.start();
        services.set(app, service);
        choiceServices.set(app, new Choices(app));
        return Promise.resolve();
      });
      fastify.addHook('preClose', async () => {
        const service = services.get(app);
        services.delete(app);
        choiceServices.delete(app);
        ports?.close();
        await service?.close();
      });
      fastify.register((scope, _options, done) => {
        // The project's own requests: bodies stream through untouched (the proxy), or are read here (saves, forms).
        scope.removeAllContentTypeParsers();
        scope.addContentTypeParser('*', (_request, _payload, parsed) => {
          parsed(null);
        });
        registerRaw(scope, app, () => ports, pageHeaders);
        done();
      });
      fastify.server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
        const match = CAP_PATH.exec(request.url ?? '');
        if (match === null) {
          if (fastify.server.listenerCount('upgrade') === 1) socket.destroy();
          return;
        }
        void upgrade(app, () => ports, upgradeProxy, request, socket, head, match).catch(() => {
          refuseUpgrade(socket, 502, 'The preview could not be reached.');
        });
      });
    },
  });
}

// ---------------------------------------------------------------------------------------------- raw routes

type Ports = () => PortRouter | undefined;

function registerRaw(scope: FastifyInstance, app: AppServices, ports: Ports, pageHeaders: typeof safetyHeaders): void {
  for (const kind of ['pv', 'p'] as const) {
    scope.get(`/${kind}/:id`, async (request, reply) => {
      const { id } = request.params as { id: string };
      return reply.code(308).header('location', `/${kind}/${id}/`).send();
    });
    scope.route({
      method: ['GET', 'POST'],
      url: `/${kind}/:id/`,
      handler: async (request, reply) => entry(app, kind, request, reply),
    });
  }
  scope.route({
    method: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    url: '/pv/:id/c/:cap/*',
    handler: async (request, reply) => liveRequest(app, ports, request, reply),
  });
  scope.route({
    method: ['GET', 'HEAD', 'PUT', 'OPTIONS'],
    url: '/p/:id/c/:cap/*',
    handler: async (request, reply) => pageRequest(app, request, reply, pageHeaders),
  });
  scope.route({
    method: ['GET', 'HEAD', 'PUT', 'OPTIONS'],
    url: '/pf/:id/c/:cap/*',
    handler: async (request, reply) => filesRequest(app, request, reply),
  });
}

/** A hub-owned page (never the project's): no script, nothing but its own form. */
function hubPage(reply: FastifyReply, status: number, title: string, body: string): FastifyReply {
  reply.hijack();
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{font:16px system-ui,sans-serif;max-width:28rem;margin:4rem auto;padding:0 1rem}input,button{font:inherit;padding:.5rem;margin-block:.25rem}</style></head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`;
  reply.raw.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy':
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'self'",
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  });
  reply.raw.end(html);
  return reply;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);
}

async function readBody(request: FastifyRequest, limit: number): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.raw) {
    size += (chunk as Buffer).length;
    if (size > limit) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** `/pv/<id>/` and `/p/<id>/`: public is let in, a password share asks for it, anything else is refused. */
async function entry(
  app: AppServices,
  kind: 'pv' | 'p',
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const service = previews(app);
  const { id } = request.params as { id: string };
  const target = kind === 'pv' ? 'live' : 'page';
  const mode = await service.modeOf(target, id);
  const what = kind === 'pv' ? 'preview' : 'page';
  if (mode === undefined) return hubPage(reply, 404, 'Not found', `<p>There is no such ${what}.</p>`);
  let letIn = mode === 'public';
  if (mode === 'password') {
    if (request.method === 'POST') {
      if (!passwordTries.take(`${requestClientKey(request, app.config.TRUST_PROXY)}:${id}`, Date.now())) {
        return hubPage(reply, 429, 'Too many tries', '<p>Wait a few minutes, then try again.</p>');
      }
      const form = new URLSearchParams((await readBody(request, 4096)) ?? '');
      letIn = await service.passwordOpens(target, id, form.get('password') ?? '');
      if (!letIn) return passwordForm(reply, what, true);
    } else {
      return passwordForm(reply, what, false);
    }
  }
  if (!letIn) {
    return hubPage(
      reply,
      403,
      `This ${what} is private`,
      `<p>Only people it is shared with can open it.</p><p><a href="${landingLink(kind, id)}">Sign in and open it</a></p>`,
    );
  }
  const viewer = PreviewService.anonymousViewer();
  if (kind === 'pv') {
    try {
      await service.wakeLive(id);
    } catch (error) {
      return hubPage(reply, 503, 'The preview is not running', `<p>${escapeHtml((error as Error).message)}</p>`);
    }
    return reply
      .code(303)
      .header('location', service.openLiveFor(id, viewer).url)
      .header('cache-control', 'no-store')
      .send();
  }
  const row = await service.pageRow(id);
  const opened = row === undefined ? null : service.openPageFor(row, viewer);
  if (opened === null)
    return hubPage(reply, 404, 'Nothing published yet', '<p>This page has no published version.</p>');
  return reply.code(303).header('location', opened.url).header('cache-control', 'no-store').send();
}

function passwordForm(reply: FastifyReply, what: string, wrong: boolean): FastifyReply {
  return hubPage(
    reply,
    wrong ? 401 : 200,
    `This ${what} needs a password`,
    `${wrong ? '<p role="alert">That password is not right.</p>' : ''}<form method="post"><label>Password <input type="password" name="password" autocomplete="current-password" required></label> <button type="submit">Open</button></form>`,
  );
}

function capParts(request: FastifyRequest): { id: string; cap: string; rest: string; search: string } {
  const params = request.params as { id: string; cap: string; '*': string };
  const url = request.raw.url ?? '';
  const q = url.indexOf('?');
  return { id: params.id, cap: params.cap, rest: params['*'], search: q === -1 ? '' : url.slice(q) };
}

function refuse(reply: FastifyReply, status: number, message: string): FastifyReply {
  reply.hijack();
  reply.raw.writeHead(status, {
    ...safetyHeaders(),
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
  });
  reply.raw.end(message);
  return reply;
}

/** A live preview's request: the capability, then the dev server through a port forward (retried once on a woken sandbox). */
/** The dev server's socket: through the sandbox's port router, or on loopback in local mode (./local-live.ts). */
function dial(
  router: PortRouter,
  target: { readonly runnerId: string; readonly sandboxId: string },
  port: number,
): Promise<Duplex> {
  return target.runnerId === LOCAL_RUNNER ? openLoopback(port) : router.open(target.runnerId, target.sandboxId, port);
}

async function liveRequest(
  app: AppServices,
  ports: Ports,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  const service = previews(app);
  const router = ports();
  const { id, cap, rest, search } = capParts(request);
  const verdict = service.verify('live', id, cap);
  if (verdict === 'expired') return refuse(reply, 410, 'This preview link expired; open the preview again.');
  if (verdict === null || router === undefined) return refuse(reply, 403, 'Not a valid preview link.');
  const lease = await service.liveTarget(id).catch(() => null);
  if (lease === null) return refuse(reply, 404, 'There is no such preview.');
  reply.hijack();
  try {
    let socket;
    try {
      socket = await dial(router, lease.target, lease.port);
    } catch (error) {
      if (!(error instanceof HttpError) || (error.code !== 'forbidden' && error.code !== 'not_found')) throw error;
      // The sandbox was idle-stopped: wake it (and its dev server) and try once more.
      await service.wakeLive(id);
      const target = await service.renewLive(id);
      socket = await dial(router, target, lease.port);
    }
    await proxyHttp(request.raw, reply.raw, socket, {
      path: `/${rest}${search}`,
      port: lease.port,
      base: `/pv/${id}/c/${cap}/`,
    });
  } catch (error) {
    app.log.warn({ err: error, projectId: id }, 'preview proxy: the dev server could not be reached');
    if (!reply.raw.headersSent) {
      reply.raw.writeHead(502, { ...safetyHeaders(), 'content-type': 'text/plain; charset=utf-8' });
      reply.raw.end('The preview server did not answer.');
    }
  } finally {
    lease.release();
  }
  return reply;
}

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.data': 'application/octet-stream',
  '.pck': 'application/octet-stream',
};

/** The content type and encoding of a served file (`x.wasm.br` is `application/wasm`, encoded `br`). */
function typeOf(file: string): { type: string; encoding: string | null } {
  const lower = file.toLowerCase();
  const encoding = lower.endsWith('.br') ? 'br' : lower.endsWith('.gz') ? 'gzip' : null;
  const inner = encoding === null ? lower : lower.slice(0, lower.lastIndexOf('.'));
  return { type: TYPES[path.extname(inner)] ?? 'application/octet-stream', encoding };
}

/** A published page's request: its version's file, its storage saves, or a preflight for them. */
async function pageRequest(
  app: AppServices,
  request: FastifyRequest,
  reply: FastifyReply,
  pageHeaders: typeof safetyHeaders,
): Promise<FastifyReply> {
  const service = previews(app);
  const { id, cap, rest, search } = capParts(request);
  const verdict = service.verify('page', id, cap);
  if (verdict === 'expired') return refuse(reply, 410, 'This page link expired; open the page again.');
  if (verdict === null) return refuse(reply, 403, 'Not a valid page link.');
  if (request.method === 'OPTIONS') {
    reply.hijack();
    reply.raw.writeHead(204, {
      ...safetyHeaders(),
      'access-control-allow-methods': 'GET, HEAD, PUT',
      'access-control-allow-headers': 'content-type',
      'access-control-max-age': '600',
    });
    reply.raw.end();
    return reply;
  }
  if (rest === '__cc/storage') {
    if (request.method !== 'PUT') return refuse(reply, 405, 'Only PUT.');
    const text = await readBody(request, STORAGE_LIMIT + 1024);
    const saved = text !== null && (await service.saveStorage(id, verdict.u, text));
    if (!saved) return refuse(reply, 413, 'Saved data is limited to 1 MiB of text.');
    reply.hijack();
    reply.raw.writeHead(204, safetyHeaders());
    reply.raw.end();
    return reply;
  }
  if (request.method === 'PUT') return refuse(reply, 405, 'A page is read-only.');
  const row = await service.pageRow(id);
  const dir = row === undefined ? null : await service.versionFolder(row, verdict.v);
  // Read as a static host reads it (./bundle.ts `staticTarget`, every lookup through `servedFile`): a folder without
  // its trailing slash (`./approach`) goes to the folder, a clean URL finds its `.html`.
  const target = dir === null ? null : await staticTarget(rest, (path) => servedFile(dir, path));
  if (target?.kind === 'folder') return relativeRedirect(reply, `${folderLocation(request)}${search}`, pageHeaders());
  const file = target?.kind === 'file' ? target.file : null;
  if (file === null) return refuse(reply, 404, 'Not found.');
  const { type, encoding } = typeOf(file);
  const headers: Record<string, string> = {
    ...pageHeaders(),
    'content-type': type,
    // A version never changes, but the capability in the path does: a file may be kept for its path's life.
    'cache-control': 'private, max-age=3600, immutable',
  };
  if (encoding !== null) headers['content-encoding'] = encoding;
  reply.hijack();
  if (type.startsWith('text/html') && encoding === null) {
    const html = await readFile(file, 'utf8');
    const saved = await service.savedStorage(id, verdict.u);
    const body = injectFirst(html, shimScript(`/p/${id}/c/${cap}/`, saved));
    reply.raw.writeHead(200, {
      ...headers,
      'cache-control': 'no-store',
      'content-length': String(Buffer.byteLength(body)),
    });
    reply.raw.end(request.method === 'HEAD' ? undefined : body);
    return reply;
  }
  const size = (await stat(file)).size;
  reply.raw.writeHead(200, { ...headers, 'content-length': String(size) });
  if (request.method === 'HEAD') {
    reply.raw.end();
    return reply;
  }
  streamFile(file, reply.raw);
  return reply;
}

/**
 * Sends a file down a response and always closes it: when the client goes away mid-transfer (an iframe reload, a closed
 * page) the read stream is destroyed with the response, so no descriptor stays on the file (on NFS a later delete would
 * leave a `.nfs…` placeholder). A read error ends the response.
 */
export function streamFile(file: string, raw: Writable): void {
  pipeline(createReadStream(file), raw, () => undefined);
}

/**
 * A RELATIVE redirect, so it stays under whatever path the page was reached by (the LAN page's preview origin, or
 * AutoHUB's preview door): `dist/` from a files preview's root, `approach/` from `…/approach`.
 */
function relativeRedirect(reply: FastifyReply, location: string, headers: Record<string, string>): FastifyReply {
  reply.hijack();
  reply.raw.writeHead(302, {
    ...headers,
    location,
    'cache-control': 'no-store',
    'content-type': 'text/plain; charset=utf-8',
  });
  reply.raw.end();
  return reply;
}

/** A folder asked for without its trailing slash: `<its last segment, as the browser sent it>/`. */
function folderLocation(request: FastifyRequest): string {
  const rawPath = (request.raw.url ?? '').split('?')[0] ?? '';
  return `${rawPath.slice(rawPath.lastIndexOf('/') + 1)}/`;
}

/**
 * `/pf/<projectId>/c/<cap>/<path>`: the project's own files, live (the editor's Preview tab). The capability names
 * the project and the person (openFiles checked they may read it); every file is read fresh and never cached, HTML
 * with the storage shim (saves kept in memory per person and project) and the live helper (./live-agent.ts) first in
 * its head. The project's data folder and its git folder are never served.
 */
async function filesRequest(app: AppServices, request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  const service = previews(app);
  const { id, cap, rest, search } = capParts(request);
  const verdict = service.verify('files', id, cap);
  if (verdict === 'expired') return refuse(reply, 410, 'This preview link expired; open the preview again.');
  if (verdict === null) return refuse(reply, 403, 'Not a valid preview link.');
  if (request.method === 'OPTIONS') {
    reply.hijack();
    reply.raw.writeHead(204, {
      ...safetyHeaders(),
      'access-control-allow-methods': 'GET, HEAD, PUT',
      'access-control-allow-headers': 'content-type',
      'access-control-max-age': '600',
    });
    reply.raw.end();
    return reply;
  }
  const storageKey = `${id}:${verdict.u}`;
  if (rest === '__cc/storage') {
    if (request.method !== 'PUT') return refuse(reply, 405, 'Only PUT.');
    const text = await readBody(request, STORAGE_LIMIT + 1024);
    const parsed = text === null ? null : parseStorage(text);
    if (parsed === null) return refuse(reply, 413, 'Saved data is limited to 1 MiB of text.');
    // Newest last; at most 500 saved (a project × person each), the oldest forgotten first.
    service.filesStorage.delete(storageKey);
    service.filesStorage.set(storageKey, parsed);
    if (service.filesStorage.size > 500) {
      const oldest = service.filesStorage.keys().next().value;
      if (oldest !== undefined) service.filesStorage.delete(oldest);
    }
    reply.hijack();
    reply.raw.writeHead(204, safetyHeaders());
    reply.raw.end();
    return reply;
  }
  if (request.method === 'PUT') return refuse(reply, 405, 'The preview is read-only.');
  const dir = await folderOfProject(app, id);
  if (dir === null) return refuse(reply, 404, 'Not found.');
  const base = `/pf/${id}/c/${cap}/`;
  // What the path stands for, as a static host reads it (./files-preview.ts `filesPreviewTarget`): the file; the built
  // site for a root with no index.html; a folder's page after its trailing slash; a clean URL's `.html`.
  const target = await filesPreviewTarget(dir, rest, app.config.PROJECT_FOLDER);
  if (target.kind === 'built') return relativeRedirect(reply, `${target.folder}/${search}`, safetyHeaders());
  if (target.kind === 'folder') return relativeRedirect(reply, `${folderLocation(request)}${search}`, safetyHeaders());
  const file = target.kind === 'file' ? target.file : null;
  const page = (html: string): FastifyReply => {
    const body = injectFirst(
      html,
      shimScript(base, service.filesStorage.get(storageKey) ?? {}) + liveAgentScript(base),
    );
    reply.hijack();
    reply.raw.writeHead(200, {
      ...safetyHeaders(),
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': String(Buffer.byteLength(body)),
    });
    reply.raw.end(request.method === 'HEAD' ? undefined : body);
    return reply;
  };
  // The root with no index.html: the offer of its dev server, else its pages (it reloads by itself once one is saved).
  if (target.kind === 'dev') return page(devServerHtml(target.server));
  if (target.kind === 'pages') return page(pagesIndexHtml(await projectPages(dir, app.config.PROJECT_FOLDER)));
  if (file === null) return refuse(reply, 404, 'Not found.');
  const { type, encoding } = typeOf(file);
  if (type.startsWith('text/html') && encoding === null) return page(await readFile(file, 'utf8'));
  const headers: Record<string, string> = { ...safetyHeaders(), 'content-type': type, 'cache-control': 'no-store' };
  if (encoding !== null) headers['content-encoding'] = encoding;
  reply.hijack();
  const size = (await stat(file)).size;
  reply.raw.writeHead(200, { ...headers, 'content-length': String(size) });
  if (request.method === 'HEAD') {
    reply.raw.end();
    return reply;
  }
  streamFile(file, reply.raw);
  return reply;
}

// ---------------------------------------------------------------------------------------------- upgrades

async function upgrade(
  app: AppServices,
  ports: Ports,
  upgradeProxy: typeof proxyUpgrade,
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  match: RegExpExecArray,
): Promise<void> {
  const service = services.get(app);
  const router = ports();
  const [, kind = '', id = '', cap = '', rest = '/', search = ''] = match;
  if (service === undefined || router === undefined) {
    refuseUpgrade(socket, 503, 'Previews are not ready yet.');
    return;
  }
  const verdict = service.verify(kind === 'pv' ? 'live' : 'page', id, cap);
  if (verdict === 'expired') {
    refuseUpgrade(socket, 410, 'This link expired.');
    return;
  }
  if (verdict === null) {
    refuseUpgrade(socket, 403, 'Not a valid link.');
    return;
  }
  if (kind === 'pv') {
    const lease = await service.liveTarget(id).catch(() => null);
    if (lease === null) {
      refuseUpgrade(socket, 404, 'There is no such preview.');
      return;
    }
    const upstream = await dial(router, lease.target, lease.port).catch(() => null);
    if (upstream === null) {
      lease.release();
      refuseUpgrade(socket, 502, 'The preview server did not answer.');
      return;
    }
    upgradeProxy(request, socket, head, upstream, { path: `${rest}${search}`, port: lease.port }, () => {
      lease.release();
    });
    return;
  }
  // A page has ONE socket: its game server's.
  if (rest !== '/ws') {
    refuseUpgrade(socket, 404, 'A page’s only socket is its /ws.');
    return;
  }
  const row = await service.pageRow(id);
  if (row === undefined) {
    refuseUpgrade(socket, 404, 'There is no such page.');
    return;
  }
  let host;
  try {
    host = await service.joinGame(row, (target, port) => router.open(target.runnerId, target.sandboxId, port));
  } catch (error) {
    refuseUpgrade(socket, error instanceof JoinRefused ? error.status : 404, (error as Error).message);
    return;
  }
  const settings = PreviewService.settingsOf(row);
  // The hub's sandbox (a runner forward) or a worker's (a protocol 1.3 forward on the server's lease).
  const upstream = settings === null ? null : await host.connect(settings.port).catch(() => null);
  if (upstream === null || settings === null) {
    service.games.abandon(id);
    refuseUpgrade(socket, 502, 'The game server did not answer.');
    return;
  }
  service.games.joined(id, socket);
  upgradeProxy(request, socket, head, upstream, { path: `/ws${search}`, port: settings.port }, () => undefined);
}
