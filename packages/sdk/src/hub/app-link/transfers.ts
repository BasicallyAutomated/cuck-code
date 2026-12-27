/**
 * The two big moves over the link (ledger P.9 and P.14, the app's half), on top of hub API 2.1's chunked transfers
 * and nothing in 2.1 changes: a `request` frame down carries one of these ops, every call is signed exactly like the
 * rest, and every piece in either direction is at most `APP_LINK_MAX_PIECE_BYTES` (8 MiB), so no request comes near
 * AutoHUB's edge ceilings (Cloudflare 100 MB, Caddy 64 MB, multipart 50 MB).
 *
 *   builds.publish   the person asked, at the hub, to publish a project's demo build. The app builds it, zips it with
 *                    a relative asset base, sends it UP as one 2.0 transfer (purpose `artifact`), then
 *                    `POST APP_LINK_MOVE_PATHS.buildDelivered` naming that transfer.
 *   imports.fromHub  the person chose a hub folder (a Network Drive) to import. The app reads the manifest (`GET
 *                    importManifest`: files, sizes, SHA-256s once staged there), fetches each file DOWN in pieces
 *                    (`GET importPiece`, resumable by index, each file's SHA-256 checked), then says what it made
 *                    (`POST importDone`).
 *
 * `POST buildFailed` is the app saying a requested build will not arrive (the build failed, was refused, or was cut
 * short by a relaunch), so the hub closes the request with the reason instead of letting it expire.
 *
 * `POST buildRequest` is the app's own start of a publish (the Publish to AutoHUB action on a linked project): the
 * hub opens the request and answers its id, then the build travels as above.
 */
import { signLinkRequest, type AppLinkSigner } from './signing.ts';
import { AppLinkError } from './client.ts';
import { APP_LINK_MAX_PIECE_BYTES } from './wire.ts';
import {
  APP_LINK_STAGED_PUBLISH_PATHS,
  type AppLinkConfirmBuildRequest,
  type AppLinkStagedBuild,
  type AppLinkStagedBuildsAnswer,
  type AppLinkStagedBuildState,
} from './hub-tools.ts';
import { parseStagedBuild, parseStagedBuilds, parseStagedBuildState } from './hub-tools-parse.ts';

/** The plugin routes these moves add, relative to the plugin base (as the app signs them). */
export const APP_LINK_MOVE_PATHS = {
  buildRequest: '/app/builds',
  buildDelivered: '/app/builds/:publishId',
  buildFailed: '/app/builds/:publishId/failed',
  importManifest: '/app/imports/:importId',
  importPiece: '/app/imports/:importId/files/:index/pieces/:piece',
  importDone: '/app/imports/:importId/done',
  /** P.12: an agent-built plugin package, STAGED at the hub (never armed or applied). */
  pluginStage: '/app/plugin-builder/stage',
} as const;

/** The ops these moves add to the `request` frames down. */
export type AppLinkMoveRequest =
  | {
      readonly op: 'builds.publish';
      readonly publishId: string;
      /** The app's own project id. */
      readonly projectId: string;
      readonly title: string;
      /** The largest zip the hub takes. */
      readonly maxBytes: number;
      readonly pieceBytes: number;
    }
  | {
      readonly op: 'imports.fromHub';
      readonly importId: string;
      /** The project name to import it as. */
      readonly name: string;
      readonly files: number;
      readonly bytes: number;
    };

export type AppLinkMoveOp = AppLinkMoveRequest['op'];

export const APP_LINK_MOVE_OPS = ['builds.publish', 'imports.fromHub'] as const satisfies readonly AppLinkMoveOp[];

export const isAppLinkMoveOp = (op: string): op is AppLinkMoveOp =>
  (APP_LINK_MOVE_OPS as readonly string[]).includes(op);

/** GET importManifest. */
export interface AppLinkImportManifest {
  readonly importId: string;
  readonly name: string;
  /** staging: the hub is still pulling files through the bridge (ask again); ready: every file can be fetched. */
  readonly state: 'staging' | 'ready' | 'delivered' | 'failed';
  readonly reason: string | null;
  readonly pieceBytes: number;
  readonly files: readonly {
    readonly index: number;
    readonly path: string;
    readonly size: number;
    readonly sha256: string | null;
    readonly pieces: number;
  }[];
}

/** POST buildDelivered's answer. */
export interface AppLinkBuildDelivered {
  readonly buildId: string;
  readonly version: number;
  readonly url: string;
}

/** POST buildFailed's body: why the build the hub asked for will not arrive (so the hub does not wait for its expiry). */
export interface AppLinkBuildFailure {
  readonly code: string;
  readonly message: string;
}

/** POST buildRequest's answer (2.3: `stage: true` when it opened a STAGED request). */
export interface AppLinkBuildRequested {
  readonly publishId: string;
  readonly stage?: boolean;
}

/**
 * P.12: the hub's answer to `POST pluginStage` (the plugin's src/server/plugin-builder/{routes,stage}.ts, copied
 * field for field). The body is `{ package: <base64 of the .ahplugin> }`, one request of at most
 * `APP_LINK_PLUGIN_STAGE_MAX_BYTES` of package (the hub's own cap; a bigger one goes through Admin › Platform ›
 * Plugins' upload).
 */
export const APP_LINK_PLUGIN_STAGE_MAX_BYTES = 8 * 1024 * 1024;

export type AppLinkPluginStageGap =
  'impersonating' | 'not-permitted' | 'unavailable' | 'too-large' | 'not-a-package' | 'refused';

export type AppLinkPluginStageAnswer =
  | {
      readonly ok: true;
      readonly state: 'staged';
      readonly pluginId: string;
      readonly version: string;
      readonly action: string;
      readonly warnings: readonly string[];
      readonly next: string;
    }
  | {
      readonly ok: false;
      readonly gap: AppLinkPluginStageGap;
      readonly why: string;
      readonly errors?: readonly string[];
    };

export interface AppLinkImportOutcome {
  readonly ok: boolean;
  readonly appProjectId?: string;
  readonly reason?: string;
}

export interface AppLinkMoveClientOptions {
  readonly hubUrl: string;
  readonly signer: AppLinkSigner;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  readonly now?: () => number;
}

/** Standard base64 (the hub's `Buffer.from(text, 'base64')`), in slices so a big package never spreads into one call. */
function base64Of(bytes: Uint8Array): string {
  let binary = '';
  for (let at = 0; at < bytes.byteLength; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}

const fill = (template: string, values: Readonly<Record<string, string>>) =>
  template.replace(/:(\w+)/g, (_match, name: string) => encodeURIComponent(values[name] ?? ''));

async function refusal(response: Response): Promise<AppLinkError> {
  const parsed: unknown = await response.json().catch(() => null);
  const error =
    typeof parsed === 'object' && parsed !== null && 'error' in parsed
      ? (parsed as { error: { code?: unknown; message?: unknown } & Record<string, unknown> }).error
      : null;
  return new AppLinkError(
    response.status,
    typeof error?.code === 'string' ? error.code : 'unauthorized',
    typeof error?.message === 'string' ? error.message : `HTTP ${String(response.status)}`,
    // The refusal's whole `error` (a storage-limit refusal carries its numbers in `details`).
    typeof error === 'object' && error !== null ? error : {},
  );
}

/** The app's client for the two moves (signed like every call of the link). */
export function createAppLinkMoveClient(options: AppLinkMoveClientOptions) {
  const base = options.hubUrl.replace(/\/+$/, '');
  const doFetch = options.fetch ?? fetch;
  const timeout = options.timeoutMs ?? 60_000;
  const now = options.now ?? (() => Date.now());
  const send = async (method: 'GET' | 'POST', path: string, json?: unknown): Promise<Response> => {
    const body = json === undefined ? null : JSON.stringify(json);
    const headers: Record<string, string> = {
      ...(await signLinkRequest(options.signer, { method, path, body }, now())),
      ...(body === null ? {} : { 'content-type': 'application/json' }),
    };
    return doFetch(`${base}${path}`, {
      method,
      headers,
      ...(body === null ? {} : { body }),
      signal: AbortSignal.timeout(timeout),
    });
  };
  const jsonOf = async <T>(response: Response): Promise<T> => {
    if (!response.ok) throw await refusal(response);
    return (await response.json()) as T;
  };
  return {
    /** The app starts a publish: the hub opens the request and answers its id. */
    /** 2.3 (`stagedPublish`): `stage: true` opens a STAGED request (nothing live before the person's Publish). */
    requestBuild: async (input: {
      readonly projectId: string;
      readonly title: string;
      readonly businessId?: string | null;
      readonly stage?: boolean;
    }) => jsonOf<AppLinkBuildRequested>(await send('POST', APP_LINK_MOVE_PATHS.buildRequest, input)),
    /** The built site arrived as transfer `transferId`: publish it for request `publishId`. */
    deliverBuild: async (publishId: string, transferId: string) =>
      jsonOf<AppLinkBuildDelivered>(
        await send('POST', fill(APP_LINK_MOVE_PATHS.buildDelivered, { publishId }), { transferId }),
      ),
    /** 2.3: a STAGED request's delivery: the hub keeps the build staged and answers what the confirm card shows. */
    async deliverStagedBuild(publishId: string, transferId: string): Promise<AppLinkStagedBuild> {
      const answer = parseStagedBuild(
        await jsonOf<unknown>(
          await send('POST', fill(APP_LINK_MOVE_PATHS.buildDelivered, { publishId }), { transferId }),
        ),
      );
      if (answer === null) throw new AppLinkError(502, 'invalid-answer', 'the hub did not answer a staged build');
      return answer;
    },
    /** 2.3: the person's Publish or Discard of a staged build (only ever from the person's own press). */
    async confirmStagedBuild(publishId: string, request: AppLinkConfirmBuildRequest): Promise<AppLinkStagedBuildState> {
      const answer = parseStagedBuildState(
        await jsonOf<unknown>(await send('POST', fill(APP_LINK_STAGED_PUBLISH_PATHS.confirm, { publishId }), request)),
      );
      if (answer === null) throw new AppLinkError(502, 'invalid-answer', 'the hub did not answer the confirm');
      return answer;
    },
    /** 2.3: where these staged builds stand (read only). */
    async stagedBuilds(publishIds: readonly string[]): Promise<AppLinkStagedBuildsAnswer> {
      const answer = parseStagedBuilds(
        await jsonOf<unknown>(await send('POST', APP_LINK_STAGED_PUBLISH_PATHS.status, { publishIds })),
      );
      if (answer === null) throw new AppLinkError(502, 'invalid-answer', 'the hub did not answer the status');
      return answer;
    },
    /** The build will not arrive: the hub closes the request as failed, with the reason, instead of waiting it out. */
    failBuild: async (publishId: string, failure: AppLinkBuildFailure) =>
      jsonOf<null>(await send('POST', fill(APP_LINK_MOVE_PATHS.buildFailed, { publishId }), failure)),
    manifest: async (importId: string) =>
      jsonOf<AppLinkImportManifest>(await send('GET', fill(APP_LINK_MOVE_PATHS.importManifest, { importId }))),
    /** One piece of one file; an answer above the piece ceiling is refused (the app never holds more than 8 MiB). */
    async piece(importId: string, index: number, piece: number): Promise<Uint8Array> {
      const response = await send(
        'GET',
        fill(APP_LINK_MOVE_PATHS.importPiece, { importId, index: String(index), piece: String(piece) }),
      );
      if (!response.ok) throw await refusal(response);
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength > APP_LINK_MAX_PIECE_BYTES) {
        throw new AppLinkError(413, 'too-large', `a piece of ${String(bytes.byteLength)} bytes is over the ceiling`);
      }
      return bytes;
    },
    /**
     * P.12: hands the hub a packed plugin (at most 8 MiB, one signed request). A refusal of the PACKAGE is an answer
     * (`ok: false` with its gap and errors); a refusal of the REQUEST (unsigned, `app-offline`, the owner no longer
     * permitted) throws `AppLinkError` with the hub's code.
     */
    async stagePlugin(bytes: Uint8Array): Promise<AppLinkPluginStageAnswer> {
      const response = await send('POST', APP_LINK_MOVE_PATHS.pluginStage, {
        package: base64Of(bytes),
      });
      const parsed: unknown = await response
        .clone()
        .json()
        .catch(() => null);
      if (typeof parsed === 'object' && parsed !== null && 'ok' in parsed) {
        const answer = parsed as AppLinkPluginStageAnswer;
        if (answer.ok || typeof answer.gap === 'string') return answer;
      }
      throw await refusal(response);
    },
    done: async (importId: string, outcome: AppLinkImportOutcome) =>
      jsonOf<null>(await send('POST', fill(APP_LINK_MOVE_PATHS.importDone, { importId }), outcome)),
  };
}

export type AppLinkMoveClient = ReturnType<typeof createAppLinkMoveClient>;
