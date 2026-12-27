/**
 * The previews module's state and decisions (A2c.1, A2c.3–A2c.5): projects' sandboxes and live previews, published
 * pages and their versions, shares, capability paths, the storage shim's records and the game servers. ./module.ts
 * puts it behind the contract routes (signed in) and the raw `/pv/` and `/p/` routes (a capability, or a share).
 *
 * The one SQLite connection (2026-11-25, `publish_build` froze the engine): a method handed a `db` runs EVERY query
 * of its call on that `db`, helpers included, never on `this.#db` (a root-handle query while the caller's transaction
 * holds the connection waits for itself; ../../core/db/connection-guard.ts refuses it). `this.#db` is only for paths
 * with no caller (the raw `/pv/` and `/p/` routes, the sweep). Callers hand the system handle (the routes' `db:
 * 'system'`, ./access-port.ts): a publish walks and writes the build OUTSIDE any transaction, then writes its rows in
 * one short one, and a wake can take a minute, which no transaction may hold the connection for.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { sql, type Kysely } from 'kysely';
import type {
  BuildCheck,
  BuildComparison,
  BuildVersion,
  CodeProjectSettings,
  LivePreview,
  MultiplayerSettings,
  PreviewOpen,
  PreviewShare,
  PreviewShareMode,
  PublishedPage,
} from '../../../src/api/contract/index.ts';
import type { ProjectRef } from '../../../runner/src/vocabulary.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { isUniqueViolation } from '../../core/db/errors.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { conflict, forbidden, HttpError, notFound, validation } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { openForCode, type OpenProject } from '../code/workspace.ts';
import { projectsDb } from '../code/projects-repo.ts';
import { settingsOf } from '../code/projects-service.ts';
import { nonAdminsMayWrite } from '../code/writers.ts';
import { appDataPathsOf, NO_SANDBOX_PREVIEW, sandboxArgs, sandboxChoice } from '../sessions/local-sandbox.ts';
import { projectEgressPolicy } from '../sandbox-egress/policy.ts';
import type { Duplex } from 'node:stream';
import { machinesOf } from '../machines/module.ts';
import { actorFor } from '../machines/service.ts';
import { atLeast } from '../machines/rules.ts';
import type { SandboxService } from '../sandboxes/service.ts';
import { assertFits } from '../storage/limits.ts';
import { projectsRoot } from '../storage/module.ts';
import { folderOfPlace } from '../project-folders/folder.ts';
import { resolveInFolder, type ProjectPlace } from '../storage/root.ts';
import { hashPassword, mayOpen, MAX_PASSWORD, MIN_PASSWORD, passwordMatches, type ShareMode } from './access.ts';
import { compareManifests, readManifest, versionDir, walkBuild, writeVersion } from './bundle.ts';
import { capabilityKey, signCap, verifyCap, type CapPurpose, type PageCap } from './capability.ts';
import {
  capsFor,
  GameServers,
  JoinRefused,
  MAX_PLAYERS,
  PUBLIC_MAX_PLAYERS,
  PUBLIC_MAX_SECONDS,
  type Target,
} from './multiplayer.ts';
import {
  checkCommand,
  listening,
  devServerEnv,
  startProcess,
  waitListening,
  type RunningProcess,
} from './processes.ts';
import { hubGameHost, type GameHost } from './game-host.ts';
import { workerGameHost, type WorkerGamePlace } from './worker-game.ts';
import { argvOf, previewsDb, type LiveRow, type PageRow, type PreviewsDb, type VersionRow } from './repo.ts';
import { parseStorage, STORAGE_LIMIT } from './shim.ts';
import { checkBuild, type WorksCheck } from './works-check.ts';
import { devServerOf, type DevServer } from './dev-server.ts';
import { secretFor } from '../../core/secrets/app-keys.ts';
import {
  LOCAL_RUNNER,
  LOCAL_TARGET,
  localLive,
  loopbackListening,
  startLocalProcess,
  waitLoopback,
} from './local-live.ts';
import { folderOfProject } from '../project-folders/folder.ts';

const SERVER_OWNER = '00000000-0000-0000-0000-000000000000';
/** A capability path's life: a page loaded in this window keeps working; a new visit gets a new one. */
export const CAP_SECONDS = 2 * 3600;
/** A woken dev server with no request through the proxy for this long is stopped (then A1.9's idle stop). */
export const LIVE_IDLE_SECONDS = 15 * 60;
const LIVE_START_TIMEOUT_MS = 60_000;
const DEV_SERVER_CAP_SECONDS = 6 * 3600 - 60;
/**
 * Why a root-absolute URL breaks a preview or a page, and what to do (backlog preview-proxy-base): both are served
 * under their own link path, which the hub does not rewrite inside the page.
 */
export const ROOT_ABSOLUTE_HINT =
  'Pages and previews are served under their own link path (/p/<page>/… or /pv/<project>/c/<token>/…), not at the ' +
  'site root, so a src or href starting with "/" misses the page and 404s. Use page-relative URLs: base \'./\' in ' +
  'Vite, "homepage": "." in Create React App, no <base href="/">; for Next.js, a static export with page-relative URLs ' +
  '(next dev cannot work in a preview).';

interface Live {
  process: RunningProcess | null;
  starting: Promise<void> | null;
  lastActivity: number;
  /** Requests and sockets through the proxy now. */
  active: number;
}

export interface PreviewOptions {
  readonly capSeconds?: number;
  readonly liveIdleSeconds?: number;
}

export class PreviewService {
  readonly #app: AppServices;
  readonly #sandboxes: SandboxService;
  readonly #db: PreviewsDb;
  readonly #keys: Readonly<Record<CapPurpose, Buffer>>;
  readonly #capSeconds: number;
  readonly #liveIdleSeconds: number;
  readonly #sandboxIds = new Map<string, Target>();
  readonly #ensuring = new Map<string, Promise<Target>>();
  readonly #live = new Map<string, Live>();
  readonly games: GameServers;
  #sweep: ReturnType<typeof setInterval> | null = null;

  constructor(app: AppServices, sandboxes: SandboxService, options: PreviewOptions = {}) {
    this.#app = app;
    this.#sandboxes = sandboxes;
    // System scope: see ./repo.ts (a public page's viewer has no session to scope by).
    this.#db = previewsDb(app.db);
    this.#keys = {
      page: capabilityKey(secretFor(app.config, 'previews'), 'page'),
      live: capabilityKey(secretFor(app.config, 'previews'), 'live'),
      files: capabilityKey(secretFor(app.config, 'previews'), 'files'),
    };
    this.#capSeconds = options.capSeconds ?? CAP_SECONDS;
    this.#liveIdleSeconds = options.liveIdleSeconds ?? LIVE_IDLE_SECONDS;
    this.games = this.createGames(app.now);
  }

  /** The game servers (a verify mutant swaps them). */
  protected createGames(now: () => Date): GameServers {
    return new GameServers(now);
  }

  /** Refuses bytes past the project's subject's storage limit (A1.5), naming whose. */
  protected async assertRoom(
    root: string,
    place: ProjectPlace,
    bytes: number,
    db: Kysely<CoreTables> = this.#app.db,
  ): Promise<void> {
    // The limits are the server's rows (server admins set them), not the tenant's; the subject is the project's own
    // organisation or person (as server/features/code/files.ts does). Read on the caller's handle.
    await assertFits(db, this.#app.config, root, place, bytes);
  }

  /** The version a new visit gets: the page's current one (a rollback moves it). */
  protected versionForVisit(row: PageRow): number | null {
    return row.current_version;
  }

  start(): void {
    this.#sweep = setInterval(() => {
      void this.#idleSweep();
    }, 5_000);
    this.#sweep.unref();
  }

  async close(): Promise<void> {
    if (this.#sweep !== null) clearInterval(this.#sweep);
    await this.games.stopAll();
    await Promise.all(
      [...this.#live.values()].map((live) => (live.process === null ? Promise.resolve() : live.process.stop())),
    );
  }

  // ---------------------------------------------------------------- projects and their sandboxes

  /** The project's place, in the system scope (a public page's game server starts with no viewer). */
  async placeOf(
    projectId: string,
    db: Kysely<CoreTables> = this.#app.db,
  ): Promise<(ProjectPlace & { readonly name: string }) | null> {
    if (!isUuid(projectId)) return null;
    const row = await projectsDb(db)
      .selectFrom('code_projects')
      .select(['id', 'scope', 'org_id', 'owner_id', 'name'])
      .where('id', '=', projectId)
      .executeTakeFirst();
    return row === undefined
      ? null
      : { id: row.id, scope: row.scope, orgId: row.org_id, ownerId: row.owner_id, name: row.name };
  }

  /** The project's settings (its network among them), or null when it is gone. */
  async #settingsOf(projectId: string): Promise<CodeProjectSettings | null> {
    const row = await projectsDb(this.#app.db)
      .selectFrom('code_projects')
      .select('settings')
      .where('id', '=', projectId)
      .executeTakeFirst();
    return row === undefined ? null : settingsOf(row.settings);
  }

  #runnerId(): string {
    const runnerId = this.#app.config.CODE_RUNNER_ID ?? this.#app.config.FLEET_HUB_RUNNER_ID;
    if (runnerId === undefined) {
      throw new HttpError('unavailable', 'No sandbox runner is configured on this server (CODE_RUNNER_ID).', {
        retryable: false,
      });
    }
    return runnerId;
  }

  /** The project's sandbox, ensured (woken when it was idle-stopped). One ensure at a time per project. */
  async sandboxFor(place: ProjectPlace & { readonly name: string }, renew = false): Promise<Target> {
    // Local mode with no runner (./local-live.ts): the dev server is on this machine.
    if (localLive(this.#app)) return LOCAL_TARGET;
    const known = this.#sandboxIds.get(place.id);
    if (known !== undefined && !renew) return known;
    let pending = this.#ensuring.get(place.id);
    if (pending === undefined) {
      pending = (async () => {
        const runnerId = this.#runnerId();
        const project: ProjectRef = {
          scope: place.scope,
          ownerId:
            place.scope === 'org'
              ? (place.orgId ?? '')
              : place.scope === 'personal'
                ? (place.ownerId ?? '')
                : SERVER_OWNER,
          projectId: place.id,
        };
        // The project's own network (A4b.3), cut by its blocks: the sandbox is the project's, shared with the code
        // workspace, so an ensure without it would remake a networked sandbox with none (and back on the next turn).
        const settings = await this.#settingsOf(place.id);
        const egress =
          settings === null ? undefined : await projectEgressPolicy(this.#app, { id: place.id, place, settings });
        const view = await this.#sandboxes.ensure({
          runnerId,
          project,
          profile: this.#app.config.CODE_SANDBOX_PROFILE,
          label: `Preview · ${place.name}`,
          priority: 'interactive',
          ...(egress === undefined ? {} : { egress }),
        });
        const target = { runnerId, sandboxId: view.sandboxId };
        this.#sandboxIds.set(place.id, target);
        return target;
      })().finally(() => this.#ensuring.delete(place.id));
      this.#ensuring.set(place.id, pending);
    }
    return pending;
  }

  /** Whether `principal` can see the project (its scope rule), without throwing. */
  async #projectViewer(db: Kysely<CoreTables>, principal: Principal, projectId: string): Promise<OpenProject | null> {
    try {
      return await openForCode(db, this.#app, principal, projectId, 'read');
    } catch (error) {
      if (error instanceof HttpError && (error.code === 'not_found' || error.code === 'forbidden')) return null;
      throw error;
    }
  }

  // ---------------------------------------------------------------- capabilities

  issue(
    purpose: CapPurpose,
    id: string,
    version: number,
    viewer: string,
  ): { readonly token: string; readonly expiresAt: Date } {
    const exp = Math.floor(this.#app.now().getTime() / 1000) + this.#capSeconds;
    return {
      token: signCap(this.#keys[purpose], { p: id, v: version, u: viewer, exp }),
      expiresAt: new Date(exp * 1000),
    };
  }

  verify(purpose: CapPurpose, id: string, token: string): PageCap | 'expired' | null {
    const check = verifyCap(this.#keys[purpose], token, this.nowSeconds());
    if (!check.ok) return check.reason === 'expired' ? 'expired' : null;
    return check.cap.p === id ? check.cap : null;
  }

  /** Now, in seconds (capability expiry is read against it). */
  protected nowSeconds(): number {
    return Math.floor(this.#app.now().getTime() / 1000);
  }

  static anonymousViewer(): string {
    return `anon:${randomBytes(16).toString('base64url')}`;
  }

  #link(kind: 'live' | 'page', id: string): string {
    const base = (this.#app.config.PUBLIC_URL ?? `http://localhost:${String(this.#app.config.PORT)}`).replace(
      /\/$/,
      '',
    );
    return `${base}/${kind === 'live' ? 'pv' : 'p'}/${id}/`;
  }

  // ---------------------------------------------------------------- shares

  async #share(
    kind: 'live' | 'page',
    id: string,
    mode: ShareMode,
    passwordHash: string | null,
    db: PreviewsDb = this.#db,
  ): Promise<PreviewShare> {
    const people =
      mode === 'people'
        ? await db
            .$extendTables<{ users: { id: string; email: string; display_name: string } }>()
            .selectFrom('preview_people as pp')
            .innerJoin('users as u', (join) => join.on(sql<boolean>`cast(u.id as text) = pp.user_id`))
            .select(['u.id as userId', 'u.email as email', 'u.display_name as displayName'])
            .where('pp.target_kind', '=', kind)
            .where('pp.target_id', '=', id)
            .orderBy('u.email')
            .execute()
        : [];
    return { mode, people, hasPassword: passwordHash !== null, link: this.#link(kind, id) };
  }

  async #named(kind: 'live' | 'page', id: string, userId: string, db: PreviewsDb = this.#db): Promise<boolean> {
    const row = await db
      .selectFrom('preview_people')
      .select('user_id')
      .where('target_kind', '=', kind)
      .where('target_id', '=', id)
      .where('user_id', '=', userId)
      .executeTakeFirst();
    return row !== undefined;
  }

  /** Sets how a live preview or a page is shared; needs the right to change the project. */
  async setShare(
    db: Kysely<CoreTables>,
    principal: Principal,
    target: { readonly kind: 'live'; readonly projectId: string } | { readonly kind: 'page'; readonly pageId: string },
    mode: PreviewShareMode,
    people: readonly string[],
    password: string | null,
  ): Promise<PreviewShare> {
    const pdb = previewsDb(db);
    const id = target.kind === 'live' ? target.projectId : target.pageId;
    const current = target.kind === 'live' ? await this.#liveRow(id, pdb) : await this.#pageRow(id, pdb);
    if (current === undefined) throw notFound(target.kind === 'live' ? 'The preview' : 'The page');
    const projectId = 'project_id' in current ? current.project_id : id;
    await openForCode(db, this.#app, principal, projectId, 'work');
    if (password !== null && (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD)) {
      throw validation(`A password has ${String(MIN_PASSWORD)} to ${String(MAX_PASSWORD)} characters.`);
    }
    if (mode === 'password' && password === null && current.password_hash === null) {
      throw validation('Set a password for a password share.');
    }
    const hash = password !== null ? await hashPassword(password) : mode === 'password' ? current.password_hash : null;
    const userIds: string[] = [];
    if (mode === 'people') {
      const lookup = pdb.$extendTables<{ users: { id: string; email_normalized: string } }>();
      for (const email of people) {
        const user = await lookup
          .selectFrom('users')
          .select('id')
          .where('email_normalized', '=', email.trim().toLowerCase())
          .executeTakeFirst();
        if (user === undefined) throw validation(`No account has the address ${email}.`);
        userIds.push(user.id);
      }
    }
    // The caller's transaction when it is one, else a short one of its own (../../core/db/tenancy.ts).
    await transaction(pdb, async (trx) => {
      if (target.kind === 'live') {
        await trx
          .updateTable('preview_live')
          .set({ share_mode: mode, password_hash: hash })
          .where('project_id', '=', id)
          .execute();
      } else {
        await trx
          .updateTable('preview_pages')
          .set({ share_mode: mode, password_hash: hash, updated_at: this.#app.now() })
          .where('id', '=', id)
          .execute();
      }
      await trx
        .deleteFrom('preview_people')
        .where('target_kind', '=', target.kind)
        .where('target_id', '=', id)
        .execute();
      if (userIds.length > 0) {
        await trx
          .insertInto('preview_people')
          .values([...new Set(userIds)].map((user_id) => ({ target_kind: target.kind, target_id: id, user_id })))
          .execute();
      }
    });
    if (target.kind === 'page' && mode === 'public') {
      // A public page's game server runs under the hard caps from now on: restart it under them.
      await this.games.stopAll(id);
    }
    return this.#share(target.kind, id, mode, hash, pdb);
  }

  /** Whether a password opens a share now (the caller rate-limits). */
  async passwordOpens(kind: 'live' | 'page', id: string, password: string): Promise<boolean> {
    const row = kind === 'live' ? await this.#liveRow(id) : await this.#pageRow(id);
    if (row?.share_mode !== 'password') return false;
    return passwordMatches(password, row.password_hash);
  }

  /** The share mode of a live preview or page (undefined: none). */
  async modeOf(kind: 'live' | 'page', id: string): Promise<ShareMode | undefined> {
    const row = kind === 'live' ? await this.#liveRow(id) : await this.#pageRow(id);
    return row?.share_mode;
  }

  // ---------------------------------------------------------------- live previews (A2c.1)

  #liveRow(projectId: string, db: PreviewsDb = this.#db): Promise<LiveRow | undefined> {
    if (!isUuid(projectId)) return Promise.resolve(undefined);
    return db.selectFrom('preview_live').selectAll().where('project_id', '=', projectId).executeTakeFirst();
  }

  async #liveView(row: LiveRow, db: PreviewsDb = this.#db): Promise<LivePreview> {
    const live = this.#live.get(row.project_id);
    return {
      projectId: row.project_id,
      port: row.port,
      command: argvOf(row.command),
      state:
        live?.starting !== null && live?.starting !== undefined ? 'starting' : live?.process ? 'running' : 'stopped',
      share: await this.#share('live', row.project_id, row.share_mode, row.password_hash, db),
      lastActivityAt: live === undefined || live.lastActivity === 0 ? null : new Date(live.lastActivity).toISOString(),
    };
  }

  async liveOf(projectId: string, db: Kysely<CoreTables> = this.#app.db): Promise<LivePreview | null> {
    const pdb = previewsDb(db);
    const row = await this.#liveRow(projectId, pdb);
    return row === undefined ? null : this.#liveView(row, pdb);
  }

  async setLive(
    db: Kysely<CoreTables>,
    principal: Principal,
    projectId: string,
    port: number,
    command: readonly string[] | null,
  ): Promise<LivePreview> {
    const pdb = previewsDb(db);
    await openForCode(db, this.#app, principal, projectId, 'work');
    if (command !== null) {
      const problem = checkCommand(command);
      if (problem !== null) throw validation(problem);
    }
    const values = {
      port,
      command: command === null ? null : JSON.stringify(command),
      updated_by: principal.userId,
      updated_at: this.#app.now(),
    };
    await pdb
      .insertInto('preview_live')
      .values({ project_id: projectId, share_mode: 'private', ...values })
      .onConflict((oc) => oc.column('project_id').doUpdateSet(values))
      .execute();
    // A different port or command applies from the next visit: a server the hub started is stopped now.
    await this.#live.get(projectId)?.process?.stop();
    this.#live.delete(projectId);
    const row = await this.#liveRow(projectId, pdb);
    if (row === undefined) throw notFound('The preview');
    return this.#liveView(row, pdb);
  }

  /**
   * Stops the project's live preview's dev server (the Previews panel's Stop, the agent's `preview_server` stop):
   * a wake in flight is awaited first, so a process the wake starts is stopped too and none is orphaned by the race;
   * the next visit (`open_preview` or a link) wakes it again. A stopped preview is a no-op success. Needs the right
   * to change the project (the same `work` check setLive uses).
   */
  async stopLive(db: Kysely<CoreTables>, principal: Principal, projectId: string): Promise<LivePreview> {
    const pdb = previewsDb(db);
    await openForCode(db, this.#app, principal, projectId, 'work');
    const row = await this.#liveRow(projectId, pdb);
    if (row === undefined) throw notFound('The preview');
    const live = this.#live.get(projectId);
    if (live !== undefined) {
      await live.starting?.catch(() => undefined);
      const process = live.process;
      live.process = null;
      await process?.stop();
    }
    return this.#liveView(row, pdb);
  }

  /** Stops the project's live preview's dev server and wakes it again (the panel's Restart): one call, so a visit
   * cannot slip between the stop and the start and the service owns the ordering, as it does for starting. */
  async restartLive(db: Kysely<CoreTables>, principal: Principal, projectId: string): Promise<LivePreview> {
    const pdb = previewsDb(db);
    await this.stopLive(db, principal, projectId);
    await this.wakeLive(projectId);
    const row = await this.#liveRow(projectId, pdb);
    if (row === undefined) throw notFound('The preview');
    return this.#liveView(row, pdb);
  }

  /**
   * `open_preview` on a project with no live preview yet (backlog preview-dev-server-gap): when its folder has a dev
   * script (./dev-server.ts), sets that up as the live preview (its port and command, as the Previews panel would, so
   * a person who may not change the project is refused) and answers it; null when one is set up already or there is
   * no dev script. The next wake starts it.
   */
  async setUpDevServer(db: Kysely<CoreTables>, principal: Principal, projectId: string): Promise<DevServer | null> {
    if ((await this.#liveRow(projectId, previewsDb(db))) !== undefined) return null;
    const dir = await folderOfProject(this.#app, projectId);
    const server = dir === null ? null : await devServerOf(dir, this.#app.config.PROJECT_FOLDER);
    if (server === null) return null;
    await this.setLive(db, principal, projectId, server.port, server.command);
    return server;
  }

  /** Opens a live preview for a signed-in viewer (the project's viewers, or a named person): wakes it. */
  async openLive(db: Kysely<CoreTables>, principal: Principal, projectId: string): Promise<PreviewOpen> {
    const pdb = previewsDb(db);
    const row = await this.#liveRow(projectId, pdb);
    const viewer = await this.#projectViewer(db, principal, projectId);
    if (row === undefined) throw viewer === null ? notFound('The preview') : notFound('A preview of this project');
    const named = row.share_mode === 'people' && (await this.#named('live', projectId, principal.userId, pdb));
    if (!mayOpen({ mode: row.share_mode, projectViewer: viewer !== null, named, passwordOk: false })) {
      throw notFound('The preview');
    }
    // The wake is shared work (one per project, up to a minute, ensuring the sandbox on the app's handle): it runs
    // on the system handle, so it must never be awaited inside a transaction (the guard refuses that, not hangs).
    await this.wakeLive(projectId);
    return this.openLiveFor(projectId, principal.userId);
  }

  /**
   * The project's own files, live, for the in-app preview tab: a person who may read the project, a project whose
   * folder is on this server. The capability names the project and the person; every file is read fresh.
   */
  async openFiles(db: Kysely<CoreTables>, principal: Principal, projectId: string): Promise<PreviewOpen> {
    const viewer = await this.#projectViewer(db, principal, projectId);
    if (viewer === null) throw notFound('The project');
    if ((await folderOfProject(this.#app, projectId)) === null) throw notFound('The project folder on this server');
    const { token, expiresAt } = this.issue('files', projectId, 1, principal.userId);
    return { url: `/pf/${projectId}/c/${token}/`, expiresAt: expiresAt.toISOString() };
  }

  /** The files preview's storage shim saves, per project and person, in memory (a live reload keeps them). */
  readonly filesStorage = new Map<string, Record<string, string>>();

  /** A capability URL for a viewer already let in. */
  openLiveFor(projectId: string, viewer: string): PreviewOpen {
    const { token, expiresAt } = this.issue('live', projectId, 1, viewer);
    return { url: `/pv/${projectId}/c/${token}/`, expiresAt: expiresAt.toISOString() };
  }

  /** Wakes the project's sandbox and, when a command is set and nothing listens, starts its dev server. */
  async wakeLive(projectId: string): Promise<void> {
    const row = await this.#liveRow(projectId);
    const place = await this.placeOf(projectId);
    if (row === undefined || place === null) throw notFound('The preview');
    const live = this.#liveState(projectId);
    live.lastActivity = Date.now();
    if (live.starting !== null) return live.starting;
    live.starting = (async () => {
      const command = argvOf(row.command);
      if (localLive(this.#app)) {
        await this.#wakeLocal(live, place, row.port, command);
        return;
      }
      let target = await this.sandboxFor(place);
      let up = await listening(this.#sandboxes, target, row.port).catch(() => false);
      if (!up && !(await this.#running(target))) {
        target = await this.sandboxFor(place, true);
        up = await listening(this.#sandboxes, target, row.port);
      }
      if (up || command === null) return;
      const process = startProcess(
        this.#sandboxes,
        target,
        `live-${projectId}`,
        command,
        row.port,
        DEV_SERVER_CAP_SECONDS,
        // Its outside calls go through the project's proxy, named as the preview's (A4b.2).
        devServerEnv((await this.#settingsOf(projectId))?.network ?? 'off'),
      );
      live.process = process;
      void process.done.then(() => {
        if (live.process === process) live.process = null;
      });
      if (!(await waitListening(this.#sandboxes, target, row.port, LIVE_START_TIMEOUT_MS, process.done))) {
        await process.stop();
        throw new HttpError('unavailable', 'The dev server did not start listening on its port.', { retryable: true });
      }
    })().finally(() => {
      live.starting = null;
    });
    return live.starting;
  }

  /**
   * What the local dev server's command is started through (accounts phase 5): nothing for a project only this app's
   * admins may change (today's process on this machine); for any other, the sandbox their commands run in (the project
   * folder writable, the app's own data hidden, the network as `sandbox-net`, so its port serves on this machine's
   * loopback), or a refusal when this machine has none. Its environment stays PATH, HOME and PORT either way.
   */
  async #confinement(place: ProjectPlace, cwd: string): Promise<readonly string[]> {
    if (!(await nonAdminsMayWrite(this.#app.db, place))) return [];
    const choice = await sandboxChoice(this.#app.config.LOCAL_SANDBOX);
    if (choice.kind !== 'sandboxed') throw forbidden(NO_SANDBOX_PREVIEW);
    const options = { network: true, hide: appDataPathsOf(this.#app.config) };
    return [choice.tool, ...sandboxArgs(cwd, options), '--chdir', cwd, '--'];
  }

  /** Local mode: the dev server on this machine, started in the project folder when a command is set. */
  async #wakeLocal(live: Live, place: ProjectPlace, port: number, command: readonly string[] | null): Promise<void> {
    if ((await loopbackListening(port)) || command === null) return;
    const cwd = await resolveInFolder(
      await projectsRoot(this.#app),
      await folderOfPlace(this.#app, this.#app.db, place),
      '.',
    );
    const process = startLocalProcess(
      cwd,
      [...(await this.#confinement(place, cwd)), ...command],
      port,
      DEV_SERVER_CAP_SECONDS,
    );
    live.process = process;
    void process.done.then(() => {
      if (live.process === process) live.process = null;
    });
    if (!(await waitLoopback(port, LIVE_START_TIMEOUT_MS, process.done))) {
      await process.stop();
      throw new HttpError('unavailable', `The dev server did not start listening on port ${String(port)}.`, {
        retryable: true,
      });
    }
  }

  async #running(target: Target): Promise<boolean> {
    if (target.runnerId === LOCAL_RUNNER) return true;
    try {
      const stats = (await this.#sandboxes.call(target.runnerId, 'stats', { sandboxId: target.sandboxId }, 5_000)) as {
        readonly running: boolean;
      };
      return stats.running;
    } catch {
      return false;
    }
  }

  #liveState(projectId: string): Live {
    let live = this.#live.get(projectId);
    if (live === undefined) {
      live = { process: null, starting: null, lastActivity: 0, active: 0 };
      this.#live.set(projectId, live);
    }
    return live;
  }

  /** The port and sandbox a live preview's request goes to; marks it active until `release`. */
  async liveTarget(projectId: string): Promise<{ readonly target: Target; readonly port: number; release(): void }> {
    const row = await this.#liveRow(projectId);
    const place = await this.placeOf(projectId);
    if (row === undefined || place === null) throw notFound('The preview');
    const live = this.#liveState(projectId);
    live.active += 1;
    live.lastActivity = Date.now();
    let released = false;
    return {
      target: await this.sandboxFor(place).catch((error: unknown) => {
        live.active -= 1;
        throw error;
      }),
      port: row.port,
      release: () => {
        if (released) return;
        released = true;
        live.active -= 1;
        live.lastActivity = Date.now();
      },
    };
  }

  /** The sandbox was found stopped mid-request: ensure it again (the dev server must be woken again too). */
  async renewLive(projectId: string): Promise<Target> {
    const place = await this.placeOf(projectId);
    if (place === null) throw notFound('The preview');
    return this.sandboxFor(place, true);
  }

  /**
   * The project is being deleted (../code/projects-delete.ts, through this module's `releaseProject` hook, before its
   * rows go): its live preview's dev server is stopped (one still starting is waited for, then stopped), its
   * published pages' game servers are stopped and their ports given back, and nothing of it stays in memory, so no
   * process keeps serving, or holding a port for, a project that is gone. Another project's previews are untouched.
   * Answers whether anything was running.
   */
  async releaseProject(projectId: string): Promise<boolean> {
    const live = this.#live.get(projectId);
    this.#live.delete(projectId);
    this.#sandboxIds.delete(projectId);
    const pages = await this.#db.selectFrom('preview_pages').select('id').where('project_id', '=', projectId).execute();
    const games = pages.filter((page) => this.games.running(page.id)).length;
    await Promise.all(pages.map((page) => this.games.forget(page.id)));
    if (live === undefined) return games > 0;
    await live.starting?.catch(() => undefined);
    const process = live.process;
    live.process = null;
    await process?.stop();
    return games > 0 || process !== null;
  }

  async #idleSweep(): Promise<void> {
    const now = Date.now();
    for (const live of this.#live.values()) {
      if (live.process === null || live.active > 0 || live.starting !== null) continue;
      if (now - live.lastActivity < this.#liveIdleSeconds * 1000) continue;
      const process = live.process;
      live.process = null;
      await process.stop();
    }
  }

  // ---------------------------------------------------------------- published pages (A2c.3)

  #pageRow(pageId: string, db: PreviewsDb = this.#db): Promise<PageRow | undefined> {
    if (!isUuid(pageId)) return Promise.resolve(undefined);
    return db.selectFrom('preview_pages').selectAll().where('id', '=', pageId).executeTakeFirst();
  }

  async pageRow(pageId: string): Promise<PageRow | undefined> {
    return this.#pageRow(pageId);
  }

  static settingsOf(row: PageRow): MultiplayerSettings | null {
    const command = argvOf(row.mp_command);
    if (command === null || row.mp_port === null || row.mp_max_players === null || row.mp_time_seconds === null)
      return null;
    const machine =
      row.mp_machine_id === null || row.mp_machine_folder === null
        ? null
        : { machineId: row.mp_machine_id, folder: row.mp_machine_folder };
    return {
      command,
      port: row.mp_port,
      maxPlayers: row.mp_max_players,
      timeLimitSeconds: row.mp_time_seconds,
      machine,
    };
  }

  /** Where the page's game server runs when it is a worker (and whose lease it is), or null: the hub. */
  static gamePlaceOf(row: PageRow): WorkerGamePlace | null {
    return row.mp_machine_id === null || row.mp_machine_folder === null || row.mp_machine_user === null
      ? null
      : { machineId: row.mp_machine_id, folder: row.mp_machine_folder, userId: row.mp_machine_user };
  }

  async #pageView(row: PageRow, db: PreviewsDb = this.#db): Promise<PublishedPage> {
    const versions = await db
      .selectFrom('preview_versions')
      .selectAll()
      .where('page_id', '=', row.id)
      .orderBy('version', 'desc')
      .execute();
    const settings = PreviewService.settingsOf(row);
    return {
      id: row.id,
      projectId: row.project_id,
      name: row.name,
      currentVersion: row.current_version,
      versions: versions.map(versionView),
      share: await this.#share('page', row.id, row.share_mode, row.password_hash, db),
      multiplayer: settings,
      multiplayerState: settings === null ? null : this.games.state(row.id, settings, row.share_mode),
    };
  }

  async pagesOf(projectId: string, db: Kysely<CoreTables> = this.#app.db): Promise<PublishedPage[]> {
    const pdb = previewsDb(db);
    const rows = await pdb
      .selectFrom('preview_pages')
      .selectAll()
      .where('project_id', '=', projectId)
      .orderBy('created_at', 'desc')
      .execute();
    return Promise.all(rows.map((row) => this.#pageView(row, pdb)));
  }

  async #buildDir(project: OpenProject, dir: string): Promise<string> {
    const root = await projectsRoot(this.#app);
    const real = await resolveInFolder(root, project.dir, dir);
    const info = await stat(real).catch(() => null);
    if (!info?.isDirectory()) throw notFound(`The folder ${dir}`);
    return real;
  }

  async check(db: Kysely<CoreTables>, principal: Principal, projectId: string, dir: string): Promise<BuildCheck> {
    const project = await openForCode(db, this.#app, principal, projectId, 'read');
    const real = await this.#buildDir(project, dir);
    const build = await walkBuild(real, this.#app.config.PROJECT_FOLDER);
    const result = await checkBuild(build.files, (file) => readFile(path.join(real, file), 'utf8'));
    return { dir, ...result, files: build.files.length, bytes: build.bytes };
  }

  /**
   * Publishes a build folder as a new page or a new version of one; refused when it needs a service, or past a limit.
   * Every query runs on `db`. The build is walked, checked and copied first, with no transaction open; then its rows
   * land in ONE short transaction (the caller's, when `db` is one). Two publishes racing for one version: the second
   * is a conflict.
   */
  async publish(
    db: Kysely<CoreTables>,
    principal: Principal,
    projectId: string,
    input: {
      readonly pageId: string | null;
      readonly dir: string;
      readonly name: string;
      readonly note: string | null;
    },
  ): Promise<PublishedPage> {
    const pdb = previewsDb(db);
    const project = await openForCode(db, this.#app, principal, projectId, 'work');
    const existing = input.pageId === null ? undefined : await this.#pageRow(input.pageId, pdb);
    if (input.pageId !== null && existing?.project_id !== projectId) throw notFound('The page');
    const real = await this.#buildDir(project, input.dir);
    const build = await walkBuild(real, this.#app.config.PROJECT_FOLDER);
    const works: WorksCheck = await checkBuild(build.files, (file) => readFile(path.join(real, file), 'utf8'));
    if (works.verdict !== 'page') {
      const blocks = works.findings.filter((finding) => finding.severity === 'blocks');
      throw new HttpError(
        'conflict',
        'This build needs a service, not a page: ' +
          blocks
            .map((finding) =>
              finding.file === '' ? finding.code : `${finding.code} (${finding.file}:${String(finding.line)})`,
            )
            .join(', ') +
          (blocks.some((finding) => finding.code === 'root-absolute') ? ` ${ROOT_ABSOLUTE_HINT}` : ''),
      );
    }
    const root = await projectsRoot(this.#app);
    // The bundle counts toward the project's subject (A1.5): refused at the byte, naming whose limit.
    await this.assertRoom(root, project.place, build.bytes, db);
    const pageId = existing?.id ?? randomUUID();
    const last =
      existing === undefined
        ? undefined
        : await pdb
            .selectFrom('preview_versions')
            .select((eb) => eb.fn.max('version').as('top'))
            .where('page_id', '=', pageId)
            .executeTakeFirst();
    const version = (last?.top ?? 0) + 1;
    // The file work, outside any transaction of ours (it can take a while for a big build).
    await writeVersion(build, root, project.place, pageId, version);
    const now = this.#app.now();
    try {
      await transaction(pdb, async (trx) => {
        if (existing === undefined) {
          await trx
            .insertInto('preview_pages')
            .values({
              id: pageId,
              project_id: projectId,
              name: input.name,
              current_version: null,
              share_mode: 'private',
              password_hash: null,
              mp_command: null,
              mp_port: null,
              mp_max_players: null,
              mp_time_seconds: null,
              mp_machine_id: null,
              mp_machine_folder: null,
              mp_machine_user: null,
              created_by: principal.userId,
              created_at: now,
              updated_at: now,
            })
            .execute();
        }
        await trx
          .insertInto('preview_versions')
          .values({
            page_id: pageId,
            version,
            bytes: build.bytes,
            files: build.files.length,
            note: input.note,
            check_json: JSON.stringify(works),
            created_by: principal.userId,
            created_at: now,
          })
          .execute();
        await trx
          .updateTable('preview_pages')
          .set({ current_version: version, updated_at: now })
          .where('id', '=', pageId)
          .execute();
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('Another publish of this page landed first: publish again.');
      throw error;
    }
    const row = await this.#pageRow(pageId, pdb);
    if (row === undefined) throw notFound('The page');
    return this.#pageView(row, pdb);
  }

  async #pageForWork(
    db: Kysely<CoreTables>,
    principal: Principal,
    pageId: string,
    need: 'read' | 'work',
  ): Promise<PageRow> {
    const row = await this.#pageRow(pageId, previewsDb(db));
    if (row === undefined) throw notFound('The page');
    await openForCode(db, this.#app, principal, row.project_id, need);
    return row;
  }

  /** Rollback (or forward): which version a new visit gets. */
  async setVersion(
    db: Kysely<CoreTables>,
    principal: Principal,
    pageId: string,
    version: number,
  ): Promise<PublishedPage> {
    const pdb = previewsDb(db);
    await this.#pageForWork(db, principal, pageId, 'work');
    const exists = await pdb
      .selectFrom('preview_versions')
      .select('version')
      .where('page_id', '=', pageId)
      .where('version', '=', version)
      .executeTakeFirst();
    if (exists === undefined) throw notFound('That version');
    await pdb
      .updateTable('preview_pages')
      .set({ current_version: version, updated_at: this.#app.now() })
      .where('id', '=', pageId)
      .execute();
    const row = await this.#pageRow(pageId, pdb);
    if (row === undefined) throw notFound('The page');
    return this.#pageView(row, pdb);
  }

  async compare(
    db: Kysely<CoreTables>,
    principal: Principal,
    pageId: string,
    from: number,
    to: number,
  ): Promise<BuildComparison> {
    const row = await this.#pageForWork(db, principal, pageId, 'read');
    const place = await this.placeOf(row.project_id, db);
    if (place === null) throw notFound('The page');
    const root = await projectsRoot(this.#app);
    const read = (version: number) =>
      readManifest(root, place, pageId, version).catch(() => {
        throw notFound(`Version ${String(version)}`);
      });
    return { from, to, ...compareManifests(await read(from), await read(to)) };
  }

  async setMultiplayer(
    db: Kysely<CoreTables>,
    principal: Principal,
    pageId: string,
    settings: MultiplayerSettings | null,
  ): Promise<PublishedPage> {
    const pdb = previewsDb(db);
    const row = await this.#pageForWork(db, principal, pageId, 'work');
    const machine = settings?.machine ?? null;
    if (machine !== null) await this.#checkGameMachine(principal, machine.machineId);
    if (settings !== null) {
      const problem = checkCommand(settings.command);
      if (problem !== null) throw validation(problem);
      if (settings.maxPlayers > MAX_PLAYERS) throw validation(`At most ${String(MAX_PLAYERS)} players.`);
      if (
        row.share_mode === 'public' &&
        (settings.maxPlayers > PUBLIC_MAX_PLAYERS || settings.timeLimitSeconds > PUBLIC_MAX_SECONDS)
      ) {
        throw validation(
          `A public page's game server allows at most ${String(PUBLIC_MAX_PLAYERS)} players and ${String(PUBLIC_MAX_SECONDS / 60)} minutes.`,
        );
      }
    }
    await this.games.stopAll(pageId);
    await pdb
      .updateTable('preview_pages')
      .set({
        mp_command: settings === null ? null : JSON.stringify(settings.command),
        mp_port: settings?.port ?? null,
        mp_max_players: settings?.maxPlayers ?? null,
        mp_time_seconds: settings?.timeLimitSeconds ?? null,
        mp_machine_id: machine?.machineId ?? null,
        mp_machine_folder: machine?.folder ?? null,
        mp_machine_user: machine === null ? null : principal.userId,
        updated_at: this.#app.now(),
      })
      .where('id', '=', pageId)
      .execute();
    const next = await this.#pageRow(pageId, pdb);
    if (next === undefined) throw notFound('The page');
    return this.#pageView(next, pdb);
  }

  /** Opens a page for a signed-in viewer: the project's viewers, a named person, or anyone when it is public. */
  async openBuild(db: Kysely<CoreTables>, principal: Principal, pageId: string): Promise<PreviewOpen> {
    const pdb = previewsDb(db);
    const row = await this.#pageRow(pageId, pdb);
    if (row === undefined) throw notFound('The page');
    const viewer = await this.#projectViewer(db, principal, row.project_id);
    const named = row.share_mode === 'people' && (await this.#named('page', pageId, principal.userId, pdb));
    if (!mayOpen({ mode: row.share_mode, projectViewer: viewer !== null, named, passwordOk: false })) {
      throw notFound('The page');
    }
    const opened = this.openPageFor(row, principal.userId);
    if (opened === null) throw notFound('A published version of this page');
    return opened;
  }

  /** A capability URL for the page's current version, for a viewer already let in (null: nothing published). */
  openPageFor(row: PageRow, viewer: string): PreviewOpen | null {
    const version = this.versionForVisit(row);
    if (version === null) return null;
    const { token, expiresAt } = this.issue('page', row.id, version, viewer);
    return { url: `/p/${row.id}/c/${token}/`, expiresAt: expiresAt.toISOString() };
  }

  /** The folder of a page's version (the capability names the version: a rollback never mixes bytes). */
  async versionFolder(row: PageRow, version: number): Promise<string | null> {
    const place = await this.placeOf(row.project_id);
    if (place === null) return null;
    return versionDir(await projectsRoot(this.#app), place, row.id, version);
  }

  /**
   * Where a joining player's game server runs (./multiplayer.ts decides the caps): the project's sandbox on the hub
   * (`hubPort` opens the runner's forward), or the worker the page's settings name (./worker-game.ts).
   */
  async joinGame(row: PageRow, hubPort: (target: Target, port: number) => Promise<Duplex>): Promise<GameHost> {
    const settings = PreviewService.settingsOf(row);
    if (settings === null) throw notFound('A game server for this page');
    const place = await this.placeOf(row.project_id);
    if (place === null) throw notFound('The page');
    const worker = PreviewService.gamePlaceOf(row);
    return this.games.join({
      pageId: row.id,
      settings,
      mode: row.share_mode,
      host: async () => {
        if (worker !== null) return this.workerGame(worker, row.id);
        let target = await this.sandboxFor(place);
        if (!(await this.#running(target))) target = await this.sandboxFor(place, true);
        return hubGameHost(this.#sandboxes, target, hubPort);
      },
    });
  }

  /** A game host on a worker (a verify mutant swaps its player stream). */
  protected workerGame(place: WorkerGamePlace, pageId: string): Promise<GameHost> {
    const machines = machinesOf(this.#app);
    if (machines === undefined) throw new JoinRefused(503, 'Machines are not ready yet.');
    return workerGameHost(machines, place, pageId);
  }

  /** A page's game server may run on a machine only where the person setting it holds Sandbox (and it runs them). */
  async #checkGameMachine(principal: Principal, machineId: string): Promise<void> {
    const machines = machinesOf(this.#app);
    if (machines === undefined) throw new HttpError('unavailable', 'Machines are not ready yet.', { retryable: true });
    let machine;
    try {
      machine = await machines.machine(machineId);
    } catch {
      throw notFound('The machine');
    }
    const level = await machines.levelOf(machineId, actorFor(principal));
    if (!atLeast(level.level, 'sandbox') || !machine.sandboxes)
      throw validation('A game server runs on a machine only where you hold Sandbox and it runs sandboxes.');
  }

  gameCaps(row: PageRow): { maxPlayers: number; timeLimitSeconds: number } | null {
    const settings = PreviewService.settingsOf(row);
    return settings === null ? null : capsFor(settings, row.share_mode);
  }

  // ---------------------------------------------------------------- the storage shim's records

  async savedStorage(pageId: string, viewer: string): Promise<Record<string, string>> {
    const row = await this.#db
      .selectFrom('preview_storage')
      .select('data')
      .where('page_id', '=', pageId)
      .where('viewer', '=', viewer)
      .executeTakeFirst();
    return row === undefined ? {} : (parseStorage(row.data) ?? {});
  }

  /** Saves a viewer's map; false when it is not one or past STORAGE_LIMIT. */
  async saveStorage(pageId: string, viewer: string, text: string): Promise<boolean> {
    const data = parseStorage(text);
    if (data === null) return false;
    const json = JSON.stringify(data);
    const bytes = Buffer.byteLength(json);
    if (bytes > STORAGE_LIMIT) return false;
    await this.#db
      .insertInto('preview_storage')
      .values({ page_id: pageId, viewer, data: json, bytes, updated_at: this.#app.now() })
      .onConflict((oc) =>
        oc.columns(['page_id', 'viewer']).doUpdateSet({ data: json, bytes, updated_at: this.#app.now() }),
      )
      .execute();
    return true;
  }
}

function versionView(row: VersionRow): BuildVersion {
  let verdict: 'page' | 'service';
  try {
    verdict = (JSON.parse(row.check_json) as { verdict?: 'page' | 'service' }).verdict ?? 'page';
  } catch {
    verdict = 'page';
  }
  return {
    version: row.version,
    createdAt: row.created_at.toISOString(),
    createdBy: row.created_by,
    bytes: Number(row.bytes),
    files: row.files,
    note: row.note,
    verdict,
  };
}
