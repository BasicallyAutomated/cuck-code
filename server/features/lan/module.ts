/**
 * The LAN page's control routes (A1.20), local mode only: `GET /v1/lan` (state) and `PUT /v1/lan` (switch it on or off,
 * set or clear the password). The page's own password change (`/__lan/password`) is the gateway's, not a route here
 * (core/lan/page-password.ts); this module audits it. Plain routes beside the contract: they are the desktop app's own business, not an API
 * a server deployment offers, and the gateway refuses to forward them (core/lan/gateway.ts `isControlPath`).
 * They answer only a request that passes the local guard (loopback Host, the launch token) AND comes from a loopback
 * peer, so a phone, however it signed in, can never turn the page off or read the password state.
 *
 * HTTPS (L.17): the page and its preview origin present the person's own certificate when LAN_TLS_CERT and LAN_TLS_KEY
 * name one, else the app's own, the one the worker gateway pins (provided by the machines feature through
 * `provideLanCertificate`, server/core/lan/tls.ts). Never plain HTTP unless the person forces it in Settings.
 *
 * The page's sign-ins are kept in this module's table (`lan_sessions`, ./sessions.ts; the rules in
 * server/core/lan/sessions.ts), so a restart of the app signs nobody out; the expired ones are deleted at start and
 * every hour. The people directory (accounts phase 2c) ends one person's sign-ins through `endLanSignInsOf`, and has the
 * page read its accounts again at once through `forgetLanAccounts`.
 *
 * `createLanModule({ interfaces, checkEveryMs })` lets a test hand in the machine's interfaces (a fake Docker or WSL
 * bridge, a network change); `lanModule` is the real one.
 */
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { webSecurityHeaders } from '../../../config/csp.ts';
import { adminAccountSource, readAdminAccount, setAdminPassword } from '../../core/auth/admin-account.ts';
import { personAccountSource } from '../../core/auth/person-accounts.ts';
import { databaseTarget } from '../../core/config.ts';
import { createLanController, LanError, type LanController, type LanStatus } from '../../core/lan/controller.ts';
import { createLanSessions } from '../../core/lan/sessions.ts';
import { isLoopbackPeer, type InterfaceSource } from '../../core/lan/network.ts';
import { fileStateStore, memoryStateStore } from '../../core/lan/state.ts';
import { lanCertificateOf, ownCertificate, type LanTlsIdentity } from '../../core/lan/tls.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { LOCAL_ORG_ID, localPrincipal, localRequestAllowed } from '../auth/local.ts';
import { databaseLanSessionRows } from './sessions.ts';

/** How often the expired sign-ins are deleted. */
const EXPIRE_EVERY_MS = 3_600_000;

const patchSchema = z
  .object({
    enabled: z.boolean().optional(),
    password: z.string().optional(),
    skipPassword: z.boolean().optional(),
    interface: z.string().min(1).max(200).optional(),
    plainHttp: z.boolean().optional(),
    // `cuck serve`'s start-up settings (controller.ts `LanStartup`): Settings never sends them.
    startup: z
      .object({ password: z.string().optional(), none: z.boolean().optional(), reset: z.boolean().optional() })
      .strict()
      .optional(),
  })
  .strict();

/**
 * The named hook the worker gateway reads (L.18, server/features/machines/gateway.ts): the LAN page's state, for the
 * interface the gateway binds (the person's pick, LAN_BIND first) and for the no-password warning its control answers
 * carry. Read only; the page's own control route stays the one place that changes it.
 */
export interface LanPageView {
  status(): LanStatus;
  readonly bindAddress: string | undefined;
}
const pages = new WeakMap<AppServices, LanPageView>();
/** This app's LAN page (undefined when the module is not loaded). */
export const lanPageOf = (services: AppServices): LanPageView | undefined => pages.get(services);

const changeListeners = new WeakMap<AppServices, Set<() => Promise<void>>>();
/**
 * Runs `listener` after every change the page's control route makes, before that route answers. The worker gateway
 * (L.18) binds the page's interface: without this it took the new pick only at its next network check, so a worker
 * pairing right after `cuck serve --interface <card>` found it not running for up to five seconds. Order-free: a
 * module may subscribe before or after this one is loaded.
 */
export function onLanPageChange(services: AppServices, listener: () => Promise<void>): void {
  const set = changeListeners.get(services) ?? new Set<() => Promise<void>>();
  set.add(listener);
  changeListeners.set(services, set);
}

/** What the people directory asks of the page's sign-ins (accounts phase 2c, ../directory/service.ts). */
interface LanAccounts {
  endSignIns(userId: string, keep: string | null): Promise<number>;
  forget(): void;
}
const accounts = new WeakMap<AppServices, LanAccounts>();

/**
 * Ends every LAN page sign-in of the person `userId` but the one keyed `keep` (a person disabled, their password reset
 * or changed), rows and cache at once (core/lan/sessions.ts › `removeFor`); answers how many ended (0 when the module
 * is not loaded). Call it once the change has COMMITTED: it writes outside the caller's transaction.
 */
export async function endLanSignInsOf(
  services: AppServices,
  userId: string,
  keep: string | null = null,
): Promise<number> {
  return (await accounts.get(services)?.endSignIns(userId, keep)) ?? 0;
}

/**
 * Makes the page read its accounts again at once (the admin's, core/auth/admin-account.ts, and everyone else's,
 * core/auth/person-accounts.ts) instead of within their 2 s window: after a COMMITTED change to a person or a password.
 */
export function forgetLanAccounts(services: AppServices): void {
  accounts.get(services)?.forget();
}

export interface LanModuleOptions {
  /** The machine's interfaces (default: `os.networkInterfaces`). */
  readonly interfaces?: InterfaceSource;
  /** How often the network is re-read while the page is on (default 5 s). */
  readonly checkEveryMs?: number;
}

export const createLanModule = (moduleOptions: LanModuleOptions = {}) =>
  defineModule({
    id: 'lan',
    migrations: new URL('./migrations/', import.meta.url),
    http(app, services) {
      const { config } = services;
      const target = databaseTarget(config);
      const stateFile =
        config.LAN_STATE_FILE ??
        (!target.url.startsWith(':memory:') ? join(dirname(target.url), 'lan.json') : undefined);
      let engineUrl: string | null = null;
      // The person's own certificate (both files), else the app's pinned one. Read at each start of the page.
      const certificate = (): LanTlsIdentity => {
        const { LAN_TLS_CERT: certFile, LAN_TLS_KEY: keyFile } = config;
        if (certFile !== undefined || keyFile !== undefined) {
          if (certFile === undefined || keyFile === undefined) {
            throw new Error('LAN_TLS_CERT and LAN_TLS_KEY go together');
          }
          return ownCertificate(certFile, keyFile);
        }
        const pinned = lanCertificateOf(services);
        if (pinned === undefined) throw new Error('no certificate was provided for the LAN page');
        return pinned();
      };
      // The page's sign-ins, in the database: a restart of the app keeps every browser signed in.
      const sessions = createLanSessions({
        rows: databaseLanSessionRows(services.db),
        now: () => services.now().getTime(),
        onTouchError: (error) => {
          app.log.warn({ err: error }, 'lan: a sign-in could not be marked used');
        },
      });
      const account = adminAccountSource(services.db, { now: () => services.now().getTime() });
      const people = personAccountSource(services.db, { now: () => services.now().getTime() });
      accounts.set(services, {
        endSignIns: (userId, keep) => sessions.removeFor(userId, keep),
        forget: () => {
          account.forget();
          people.forget();
        },
      });
      const controller: LanController = createLanController({
        sessions,
        // Once onboarding has made the admin, the page signs in by that account (core/auth/admin-account.ts), and
        // setting the page's password sets the account's. Every other enabled person signs in by their own email and
        // password (accounts phase 2c, core/auth/person-accounts.ts).
        account,
        people,
        setAccountPassword: async (password) => {
          const admin = await readAdminAccount(services.db);
          const set = admin !== null && (await setAdminPassword(services.db, admin.userId, password, services.now()));
          if (!set) throw new LanError('conflict', 'There is no admin account yet: finish the first-run set-up.');
        },
        store: stateFile === undefined ? memoryStateStore() : fileStateStore(stateFile),
        engineUrl: () => engineUrl,
        engineToken: config.LOCAL_TOKEN ?? '',
        webRoot: config.LAN_WEB_ROOT,
        appName: config.APP_NAME,
        // D.7: answered at /__lan/build for the deploy runner's version check (core/lan/health-routes.ts).
        buildId: config.CUCK_BUILD_ID ?? null,
        port: config.LAN_PORT,
        previewPort: config.LAN_PREVIEW_PORT,
        bindAddress: config.LAN_BIND,
        // The page the gateway serves gets the web build's own CSP and security headers (config/csp.ts), its
        // `frame-src` naming the preview origin, so the editor's Preview tab can frame the project's files there.
        pageHeaders: (previewOrigin) => webSecurityHeaders({ previewOrigin }),
        certificate,
        ...(moduleOptions.interfaces === undefined ? {} : { interfaces: moduleOptions.interfaces }),
        ...(moduleOptions.checkEveryMs === undefined ? {} : { checkEveryMs: moduleOptions.checkEveryMs }),
        log: app.log,
        // The page changed its own password (core/lan/page-password.ts): one audit entry, never the password.
        onPagePasswordChange: async ({ peer }) => {
          const person = await localPrincipal(services.db, services.now());
          await services.hooks.recordAudit(services.db, {
            orgId: LOCAL_ORG_ID,
            action: 'lanPage.passwordChanged',
            actorId: person.userId,
            actorName: person.displayName,
            targetKind: 'lanPage',
            targetId: 'lan',
            targetLabel: controller.status().url ?? 'lan',
            ipAddress: peer,
            details: { from: 'page', otherBrowsersSignedOut: true },
          });
        },
      });

      pages.set(services, { status: () => controller.status(), bindAddress: config.LAN_BIND });

      app.addHook('onListen', async () => {
        const address = app.server.address();
        if (typeof address !== 'object' || address === null) return;
        engineUrl = `http://127.0.0.1:${String(address.port)}`;
        await controller.start();
      });
      let housekeeping: NodeJS.Timeout | undefined;
      app.addHook('onReady', () => {
        housekeeping = setInterval(() => {
          sessions.expire().catch((error: unknown) => {
            app.log.warn({ err: error }, 'lan: the expired sign-ins could not be deleted');
          });
        }, EXPIRE_EVERY_MS);
        housekeeping.unref();
        return Promise.resolve();
      });
      app.addHook('preClose', async () => {
        clearInterval(housekeeping);
        await controller.stop();
      });

      const guard = (request: {
        headers: Parameters<typeof localRequestAllowed>[0];
        socket: { remoteAddress?: string | undefined };
      }) =>
        config.LOCAL_TOKEN !== undefined &&
        isLoopbackPeer(request.socket.remoteAddress) &&
        localRequestAllowed(request.headers, config.LOCAL_TOKEN);

      app.get('/v1/lan', (request, reply) => {
        if (!guard(request)) return reply.code(401).send({ error: 'unauthorized' });
        return reply.send(controller.status());
      });
      app.put('/v1/lan', async (request, reply) => {
        if (!guard(request)) return reply.code(401).send({ error: 'unauthorized' });
        const parsed = patchSchema.safeParse(request.body);
        if (!parsed.success) return reply.code(400).send({ error: 'validation' });
        try {
          const { enabled, password, skipPassword, interface: chosen, plainHttp, startup } = parsed.data;
          const status = await controller.apply({
            ...(enabled === undefined ? {} : { enabled }),
            ...(password === undefined ? {} : { password }),
            ...(skipPassword === undefined ? {} : { skipPassword }),
            ...(chosen === undefined ? {} : { interface: chosen }),
            ...(plainHttp === undefined ? {} : { plainHttp }),
            ...(startup === undefined
              ? {}
              : {
                  startup: {
                    ...(startup.password === undefined ? {} : { password: startup.password }),
                    ...(startup.none === undefined ? {} : { none: startup.none }),
                    ...(startup.reset === undefined ? {} : { reset: startup.reset }),
                  },
                }),
          });
          for (const listener of changeListeners.get(services) ?? []) {
            await listener().catch((error: unknown) => {
              app.log.warn({ err: error }, 'lan: a follower of the page could not take its change');
            });
          }
          return await reply.send(status);
        } catch (error) {
          if (error instanceof LanError) return reply.code(400).send({ error: error.code, message: error.message });
          throw error;
        }
      });
    },
  });

export const lanModule = createLanModule();
