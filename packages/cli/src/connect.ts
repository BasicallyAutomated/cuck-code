/**
 * The server side: an SDK client over HTTP (the `server` setting; the CLI has no sign-in since L.11, so a server that
 * wants one answers signed out), with `--server local` the app folder's engine (./engine), or,
 * with `--mock`, the app's whole mock backend in process. Then this folder's project on that server and
 * an agent session whose tools run HERE (`toolHost: 'client'`): the server streams tool requests, the local host
 * runs them (./host.ts).
 */
import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createClient,
  httpTransport,
  mockTransport,
  SdkError,
  type CodeSession,
  type CodeToolset,
  type PermissionMode,
  type SdkClient,
  type SdkLogger,
} from '../../sdk/src/index.ts';
import { envName } from './brand.ts';
import type { LocalDbImport } from './local/migrate.ts';
import { say } from './copy.ts';
import { CliError, EXIT } from './exit.ts';
import { LOCAL_SERVER, localKeyOf, localTransport } from './local/index.ts';
import { engineClient } from './engine/client.ts';
import { closeEngine, openEngine } from './engine/open.ts';
import type { CliPaths } from './paths.ts';
import type { FolderLink } from '@cuckcode/agent-runtime/areas';
import { gitCheckoutOf, resolveFolder } from './link.ts';
import type { SessionRecord, SessionStore, TranscriptEntry } from './sessions.ts';

export const MOCK_SERVER = 'mock';

export interface Connection {
  readonly client: SdkClient;
  /** The server's origin, or `mock`. */
  readonly server: string;
  readonly mock: boolean;
  /** Something to tell the person once (the CLI's old `local.db` moved into the engine, or why it was not). */
  readonly notice?: string;
  /** Stops the client (and gives back the app folder's engine when this process held it). */
  dispose(): void | Promise<void>;
}

export interface ConnectOptions {
  readonly mock: boolean;
  readonly server: string | null;
  readonly paths: CliPaths;
  readonly logger?: SdkLogger;
  /** Mock only: 0 answers at once (headless, tests); 1 paces like the app. */
  readonly latencyScale?: number;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** Proofs only: the retired in-process runtime over `<state>/local.db` instead of the engine. */
  readonly legacyLocal?: boolean;
  /** A server's own fetch: a served page's pinned, signed-in one (./transfer/served.ts). Default: the global fetch. */
  readonly fetch?: (input: URL, init: RequestInit) => Promise<Response>;
}

/** The line a launch that moved (or failed to move) the CLI's old `local.db` shows. */
function localDbNotice(moved: LocalDbImport): string {
  if (moved.state === 'failed') return say('warnings.localDbFailed', { message: moved.error ?? '' });
  return say('warnings.localDbImported', { projects: moved.projects, sessions: moved.sessions, turns: moved.turns });
}

export async function connect(options: ConnectOptions): Promise<Connection> {
  const env = options.env ?? process.env;
  if (options.mock) {
    const scenario = env[envName('MOCK_SCENARIO')];
    const client = createClient(
      mockTransport({
        latencyScale: options.latencyScale ?? 0,
        ...(scenario === undefined || scenario === '' ? {} : { scenario }),
      }),
    );
    return {
      client,
      server: MOCK_SERVER,
      mock: true,
      dispose: () => {
        client.dispose();
      },
    };
  }
  if (options.server === null) throw new CliError(EXIT.usage, say('errors.noServer'));
  if (options.server === LOCAL_SERVER && options.legacyLocal === true) {
    // The retired in-process runtime over `<state>/local.db` (A2.2), kept only as the proofs' old path (the negative
    // control of packages/cli/test/local-db-migration.test.ts): nothing the CLI runs reaches it.
    const apiKey = localKeyOf(env);
    if (apiKey === null) throw new CliError(EXIT.usage, say('errors.noLocalKey'));
    const client = createClient(localTransport({ stateDir: options.paths.stateDir, env }, apiKey));
    return {
      client,
      server: LOCAL_SERVER,
      mock: false,
      dispose: () => {
        client.dispose();
      },
    };
  }
  if (options.server === LOCAL_SERVER) {
    // Local mode (L.10): the app folder's ONE engine, booted here (`buildApp(LOCAL_MODULES)`, the agent loop and its
    // journal in this process) or attached to (the desktop app's, `cuck serve`'s, another terminal's), reached over
    // loopback with its launch token. The CLI's own `local.db` was moved into it on opening (./local/migrate.ts).
    const engine = await openEngine({ env });
    try {
      const client = await engineClient(engine, options.logger, env);
      return {
        client,
        server: LOCAL_SERVER,
        mock: false,
        ...(engine.localDb.state === 'imported' || engine.localDb.state === 'failed'
          ? { notice: localDbNotice(engine.localDb) }
          : {}),
        dispose: async () => {
          client.dispose();
          await closeEngine(engine);
        },
      };
    } catch (error) {
      await closeEngine(engine);
      throw error;
    }
  }
  const server = new URL(options.server).origin;
  const client = await serverClient(options.server, options.logger, options.fetch);
  return {
    client,
    server,
    mock: false,
    dispose: () => {
      client.dispose();
    },
  };
}

/** An SDK client for a server over HTTP (unsigned: the CLI has no sign-in, L.11). */
export async function serverClient(
  baseUrl: string,
  logger?: SdkLogger,
  fetch?: (input: URL, init: RequestInit) => Promise<Response>,
): Promise<SdkClient> {
  const transport = await httpTransport({
    baseUrl,
    ...(logger === undefined ? {} : { logger }),
    ...(fetch === undefined ? {} : { fetch }),
  });
  return createClient(transport);
}

/** An SDK failure as the CLI reports it: signed out → exit 4, anything else → exit 1. */
export function toCliError(error: unknown, server: string): CliError {
  if (error instanceof CliError) return error;
  if (error instanceof SdkError) {
    if (error.body.code === 'unauthorized') return new CliError(EXIT.auth, say('errors.signedOut', { server }));
    return new CliError(EXIT.failed, say('errors.request', { code: error.body.code, message: error.body.message }));
  }
  return new CliError(
    EXIT.failed,
    say('errors.unexpected', { message: error instanceof Error ? error.message : String(error) }),
  );
}

/** The server's linked folders (none from a mock, or when it cannot answer: this machine's still resolve). */
export async function serverLinks(connection: Connection): Promise<readonly FolderLink[]> {
  if (connection.mock) return [];
  try {
    const answer = await connection.client.api.listCodeFolderLinks();
    return answer.links.map((link) => ({ folder: link.folder, projectId: link.projectId }));
  } catch {
    return [];
  }
}

/** A project of this folder's, and the folder of it the session works in. */
export interface ProjectPlace {
  readonly projectId: string;
  /** Root-relative POSIX (the resolver's focus), or null for the project's root. */
  readonly focusPath: string | null;
}

export interface EnsureProjectOptions {
  /** The real working folder (default: `root`): its place in the project is the session's focus. */
  readonly cwd?: string;
  /** Asks the person (interactive); null or absent: headless. */
  readonly confirm?: ((question: string) => Promise<boolean>) | null;
  /** The person's home folder (default: `os.homedir()`; tests name one). */
  readonly home?: string;
}

/** True for the person's home folder or a filesystem root (`/`, `C:\`), compared as real paths. */
async function isHomeOrRoot(folder: string, home: string): Promise<boolean> {
  const real = async (at: string) => realpath(at).catch(() => path.resolve(at));
  const here = await real(folder);
  return here === (await real(home)) || path.dirname(here) === here;
}

/**
 * This folder's project on the server (cc/areas-link): the link resolver's answer (../link.ts: a link on this folder,
 * the nearest linked folder above it, a worktree's main checkout), else a new project named after the folder, linked
 * to it. Interactive, the person is ASKED first. Headless, a folder git says belongs to another checkout (a subfolder
 * of one, or a worktree) is refused rather than made a project of its own, and so are the home folder and a
 * filesystem root (a link there would never widen anything, link.ts, but it is never what a script meant); any other
 * folder gets one, as before.
 */
export async function ensureProject(
  connection: Connection,
  store: SessionStore,
  root: string,
  options: EnsureProjectOptions = {},
): Promise<ProjectPlace> {
  const { client, server } = connection;
  if (!connection.mock) {
    const place = await resolveFolder({
      folder: options.cwd ?? root,
      local: await store.links(server),
      remote: await serverLinks(connection),
    });
    if (place !== null) {
      const found = await client.api.getCodeProject(place.projectId).catch((error: unknown) => {
        if (error instanceof SdkError && error.body.code === 'not_found') return null;
        throw error;
      });
      if (found) return { projectId: found.id, focusPath: place.focusPath };
    }
    const git = await gitCheckoutOf(root);
    const name = path.basename(root) || root;
    if (options.confirm !== undefined && options.confirm !== null) {
      if (!(await options.confirm(say('confirm.createProject', { name, path: root }))))
        throw new CliError(EXIT.interrupted, say('errors.projectNotCreated', { path: root }));
    } else if (await isHomeOrRoot(root, options.home ?? os.homedir())) {
      throw new CliError(EXIT.usage, say('errors.homeNotProject', { path: root }));
    } else if (git !== null && (git.toplevel !== root || git.mainCheckout !== null)) {
      throw new CliError(
        EXIT.usage,
        say('errors.unlinkedCheckout', { path: root, checkout: git.mainCheckout ?? git.toplevel }),
      );
    }
  }
  // The project only names the folder on the server: its files stay here (client-hosted sessions).
  const project = await client.api.createCodeProject({ name: path.basename(root) || root, source: { kind: 'empty' } });
  if (!connection.mock) {
    await store.setProjectId(server, project.id);
    await client.api.putCodeFolderLink(project.id, { folder: root }).catch(() => undefined);
  }
  return { projectId: project.id, focusPath: null };
}

export interface SessionChoice {
  readonly continue: boolean;
  readonly resume: string | null;
}

export interface OpenedSession {
  readonly session: CodeSession;
  readonly record: SessionRecord;
  /** True when it continues an earlier session (its transcript is shown first). */
  readonly resumed: boolean;
  /** Something to tell the user (a mock session resumed as a new one), or null. */
  readonly notice: string | null;
}

/** A session's title: its first prompt's first line, at most 60 characters. */
export const title = (prompt: string | null): string => {
  const line = (prompt ?? '').split('\n')[0]?.trim() ?? '';
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
};

export interface OpenSessionOptions {
  readonly connection: Connection;
  readonly store: SessionStore;
  readonly root: string;
  readonly mode: PermissionMode;
  readonly toolsets: readonly CodeToolset[];
  readonly choice: SessionChoice;
  /** The first prompt (the new session's title). */
  readonly prompt: string | null;
  /** The real working folder (default: `root`): its place in the project is the session's focus. */
  readonly cwd?: string;
  /** Asks the person before a project is made for an unlinked folder; null or absent: headless. */
  readonly confirm?: ((question: string) => Promise<boolean>) | null;
  /**
   * The person named the mode (`--permission-mode`): a resumed session takes it. Absent, a resumed session whose tools
   * run on the server keeps its own mode (the app opened it here in terminal mode); one whose tools run here takes the
   * CLI's, which its local host enforces.
   */
  readonly modeNamed?: boolean;
}

/** How much of a resumed session's history the terminal shows first when this machine kept none of it. */
export const RESUMED_HISTORY = 40;

/** The session's history as the terminal shows it (its words, newest last), read from the server. */
async function serverTranscript(connection: Connection, sessionId: string): Promise<TranscriptEntry[]> {
  const page = await connection.client.api
    .listCodeSessionMessages(sessionId, { limit: 200 })
    .catch(() => ({ data: [] as const }));
  return page.data
    .filter((message) => message.content.trim() !== '')
    .map((message): TranscriptEntry => ({ role: message.role, text: message.content }))
    .slice(-RESUMED_HISTORY);
}

async function startSession(options: OpenSessionOptions, place: ProjectPlace, name: string): Promise<CodeSession> {
  return options.connection.client.api.startCodeSession(place.projectId, {
    toolHost: 'client',
    permissionMode: options.mode,
    toolsets: [...options.toolsets],
    ...(name === '' ? {} : { title: name }),
    ...(place.focusPath === null ? {} : { focusPath: place.focusPath }),
  });
}

export async function openSession(options: OpenSessionOptions): Promise<OpenedSession> {
  const { connection, store, choice } = options;
  let earlier: SessionRecord | null = null;
  if (choice.resume !== null) {
    earlier = await store.find(choice.resume);
    if (earlier?.server !== connection.server) {
      if (connection.mock) throw new CliError(EXIT.usage, say('errors.noSession', { id: choice.resume }));
      earlier = null;
    }
  } else if (choice.continue) {
    earlier = (await store.list()).find((record) => record.server === connection.server) ?? null;
    if (earlier === null) throw new CliError(EXIT.usage, say('errors.noSessions'));
  }
  const now = new Date().toISOString();
  if (!connection.mock && (earlier !== null || choice.resume !== null)) {
    // A real server still has the session (and the model's context): continue it.
    const id = earlier?.serverSessionId ?? choice.resume ?? '';
    const session = await connection.client.api.getCodeSession(id).catch((error: unknown) => {
      if (error instanceof SdkError && error.body.code === 'not_found') {
        throw new CliError(EXIT.usage, say('errors.noSession', { id }));
      }
      throw error;
    });
    const keepsOwnMode = session.toolHost === 'server' && options.modeNamed !== true;
    if (!keepsOwnMode && session.permissionMode !== options.mode) {
      await connection.client.api.updateCodeSession(session.id, { permissionMode: options.mode });
    }
    // Resumed on a machine that kept none of it (the app's own session opened in its terminal): the server's history.
    const record: SessionRecord = earlier ?? {
      id: session.id,
      serverSessionId: session.id,
      server: connection.server,
      projectId: session.projectId,
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: now,
      transcript: await serverTranscript(connection, session.id),
    };
    return { session, record, resumed: true, notice: null };
  }
  const place = await ensureProject(connection, store, options.root, {
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.confirm === undefined ? {} : { confirm: options.confirm }),
  });
  const projectId = place.projectId;
  const name = earlier?.title ?? title(options.prompt);
  const session = await startSession(options, place, name);
  const record: SessionRecord = {
    id: earlier?.id ?? (connection.mock ? `mock-${randomUUID().slice(0, 8)}` : session.id),
    serverSessionId: session.id,
    server: connection.server,
    projectId,
    title: name,
    createdAt: earlier?.createdAt ?? now,
    updatedAt: now,
    transcript: earlier?.transcript ?? [],
  };
  return {
    session,
    record,
    resumed: earlier !== null,
    notice: earlier !== null ? say('warnings.mockResume') : null,
  };
}
