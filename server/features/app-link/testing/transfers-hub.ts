/**
 * The plugin's two moves (ledger P.9 and P.14), as the AutoHUB plugin serves them (the plugin's src/server/
 * {link/transfers.ts, front-pages/publish.ts, imports/serve.ts}), bolted onto the stand-in hub through its
 * `extraRoutes` hook, for verify-app-link-transfers:
 *
 *   transfers   POST /app/transfers, PUT …/pieces/:index, POST …/complete (every piece's size, the whole's size and
 *               SHA-256 checked, the pieces joined)
 *   builds      POST /app/builds (the app starts a publish: answers its id), POST /app/builds/:publishId/failed (the
 *               build will not arrive), POST /app/builds/:publishId (the app's
 *               finished transfer is the build: read safely with the app's own zip reader, kept by id and version)
 *   imports     GET /app/imports/:id (manifest), GET …/files/:index/pieces/:piece (raw bytes), POST …/done
 *
 * It can misbehave on purpose, once each: a piece that is cut short, a piece that fails with a 503, and a file whose
 * bytes come back changed (so its checksum no longer matches what the manifest promised).
 */
import { createHash, randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import {
  APP_LINK_MAX_PIECE_BYTES,
  type AppLinkImportManifest,
} from '../../../../packages/sdk/src/hub/app-link/index.ts';
import { extractZip } from '../../imports/zip.ts';
import type { StandInHub } from './stand-in-hub.ts';

interface Transfer {
  readonly installId: string;
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
  readonly pieceBytes: number;
  readonly pieces: number;
  readonly held: Map<number, Buffer>;
  /** A big transfer's pieces are kept on disk, one file each (the stand-in holds no more than a piece of it). */
  readonly spill: string | null;
  complete: Buffer | null;
  /** A big transfer, joined on disk. */
  completeFile: string | null;
}

export interface PublishedBuild {
  readonly publishId: string;
  readonly buildId: string;
  readonly version: number;
  /** The unpacked site: relative path to bytes (empty when `readBuildFiles` was off: read `siteDir` instead). */
  readonly files: ReadonlyMap<string, Buffer>;
  /** Where the site was unpacked. */
  readonly siteDir: string;
  readonly zipBytes: number;
  readonly pieces: number;
}

interface StagedImport {
  readonly importId: string;
  readonly installId: string;
  readonly name: string;
  readonly pieceBytes: number;
  readonly files: readonly { readonly path: string; readonly bytes: Buffer }[];
  state: AppLinkImportManifest['state'];
}

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('base64url');

export class TransfersHub {
  readonly transfers = new Map<string, Transfer>();
  readonly publishRequests = new Map<
    string,
    { readonly installId: string; readonly projectId: string; readonly title: string }
  >();
  readonly builds: PublishedBuild[] = [];
  /** Builds the app said will not arrive (`POST /app/builds/:id/failed`), by publish id: the hub closes them as failed. */
  readonly failedBuilds = new Map<string, { readonly code: string; readonly message: string }>();
  readonly imports = new Map<string, StagedImport>();
  readonly importDone = new Map<
    string,
    { readonly ok: boolean; readonly appProjectId?: string; readonly reason?: string }
  >();
  /** Every piece served: file index, piece index and what was answered. */
  readonly pieceLog: {
    readonly importId: string;
    readonly index: number;
    readonly piece: number;
    readonly status: number;
  }[] = [];
  /** The biggest request body and answer seen on a transfer or piece route (never over the 8 MiB piece ceiling). */
  largestBody = 0;
  // Misbehaviour, each once:
  shortNextPiece: { readonly index: number; readonly piece: number } | null = null;
  failNextPiece: { readonly index: number; readonly piece: number } | null = null;
  /**
   * P.5: files placed in a job's files (`POST /app/jobs/files`, the plugin's src/server/launch-site/files.ts):
   * what the hub kept, once per call.
   */
  readonly jobFiles: {
    readonly installId: string;
    readonly appProjectId: string;
    readonly launchSiteJobId: string;
    readonly name: string;
    readonly mimeType: string;
    readonly bytes: Buffer;
  }[] = [];
  /** A refusal the hub answers the next `/app/jobs/files` calls with (the job's `files.upload` not held: 403). */
  refuseJobFiles: { readonly status: number; readonly code: string } | null = null;
  /** With `offer: true` in the request, a `files-not-permitted` refusal is answered `offered` (a request for the file manager). */
  allowOffers = false;
  /** The requests this hub filed for the job's file manager (a file the person could not add directly). */
  readonly jobOffers: {
    offerId: string;
    installId: string;
    appProjectId: string;
    launchSiteJobId: string;
    name: string;
    bytes: Buffer;
  }[] = [];
  /** The file index whose served bytes are changed (the manifest's SHA-256 still names the original). */
  corruptFile: number | null = null;
  /** Transfers bigger than this keep their pieces on disk (the plugin stores them in pieces too). */
  spillOverBytes = 16 * 1024 * 1024;
  /** Off: a build's files are not read back into `files` (a big one is checked from `siteDir`). */
  readBuildFiles = true;
  /**
   * P.12: packages staged through `POST /app/plugin-builder/stage` (the plugin's src/server/plugin-builder/): the
   * bytes the hub received. STAGED only: this stand-in, like the plugin, has no path to arm or apply one.
   */
  readonly stagedPlugins: { readonly installId: string; readonly bytes: Buffer }[] = [];
  /** The next stage the hub's own validation refuses, once, with these errors (the answer's `gap: "refused"`). */
  refuseNextStage: readonly string[] | null = null;
  /**
   * The owner's organizations with Cuck Code on, when more than one: a `POST /app/builds` naming none is refused as the
   * real hub does (409, `reason: choose-organization`, the organizations by name); naming one of them opens it there.
   */
  publishOrganizations: readonly { readonly id: string; readonly name: string }[] | null = null;
  /** The organization each publish request was opened in (`businessId` from the app, or null), by publish id. */
  readonly publishBusiness = new Map<string, string | null>();
  /** A refusal the next `POST /app/builds/:publishId` answers with, once (the storage limit: 413). */
  refuseNextBuild: {
    readonly status: number;
    readonly code: string;
    readonly details?: Record<string, string>;
  } | null = null;

  readonly #hub: StandInHub;
  readonly #scratch: string;

  constructor(hub: StandInHub, scratch: string) {
    this.#hub = hub;
    this.#scratch = scratch;
    hub.extraRoutes = (call) => this.#route(call);
  }

  /** The hub staged these files for the app's owner: ready to be fetched, in pieces of `pieceBytes`. */
  stageImport(
    installId: string,
    name: string,
    files: readonly { readonly path: string; readonly bytes: Buffer }[],
    pieceBytes: number,
  ): string {
    const importId = randomUUID();
    this.imports.set(importId, { importId, installId, name, pieceBytes, files, state: 'ready' });
    return importId;
  }

  manifestOf(imp: StagedImport): AppLinkImportManifest {
    return {
      importId: imp.importId,
      name: imp.name,
      state: imp.state,
      reason: null,
      pieceBytes: imp.pieceBytes,
      files: imp.files.map((file, index) => ({
        index,
        path: file.path,
        size: file.bytes.byteLength,
        sha256: digest(file.bytes),
        pieces: Math.max(1, Math.ceil(file.bytes.byteLength / imp.pieceBytes)),
      })),
    };
  }

  /** The hub opens a publish request for an install's project (what the plugin's `requestPublish` does). */
  openPublish(installId: string, projectId: string, title: string): string {
    const publishId = randomUUID();
    this.publishRequests.set(publishId, { installId, projectId, title });
    return publishId;
  }

  #send(response: ServerResponse, status: number, body: unknown): void {
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  }

  #refuse(response: ServerResponse, status: number, code: string): void {
    this.#send(response, status, { error: { code, message: code } });
  }

  async #route(call: {
    method: string;
    path: string;
    raw: Buffer;
    installId: string;
    response: ServerResponse;
  }): Promise<boolean> {
    const { method, path: route, raw, installId, response } = call;
    const json = (): Record<string, unknown> =>
      raw.length === 0 ? {} : (JSON.parse(raw.toString('utf8')) as Record<string, unknown>);
    this.largestBody = Math.max(this.largestBody, raw.length);
    let m: RegExpExecArray | null;

    if (method === 'POST' && route === '/app/transfers') {
      const b = json();
      const size = Number(b['size']);
      const pieceBytes = Number(b['pieceBytes']);
      const pieces = Number(b['pieces']);
      const transferId = String(b['transferId']);
      if (pieceBytes > APP_LINK_MAX_PIECE_BYTES) return (this.#refuse(response, 413, 'too-large'), true);
      if (pieces !== Math.max(1, Math.ceil(size / pieceBytes)))
        return (this.#refuse(response, 400, 'unauthorized'), true);
      const key = `${installId}:${transferId}`;
      const held = this.transfers.get(key);
      if (held === undefined) {
        this.transfers.set(key, {
          installId,
          name: String(b['name']),
          size,
          sha256: String(b['sha256']),
          pieceBytes,
          pieces,
          held: new Map(),
          spill: size > this.spillOverBytes ? path.join(this.#scratch, `transfer-${transferId}`) : null,
          complete: null,
          completeFile: null,
        });
      }
      const spill = this.transfers.get(key)?.spill;
      if (spill !== null && spill !== undefined) await mkdir(spill, { recursive: true });
      this.#send(response, 200, { transferId, have: [...(this.transfers.get(key)?.held.keys() ?? [])] });
      return true;
    }
    if (method === 'PUT' && (m = /^\/app\/transfers\/([^/]+)\/pieces\/(\d+)$/.exec(route)) !== null) {
      const t = this.transfers.get(`${installId}:${m[1] ?? ''}`);
      const index = Number(m[2]);
      if (t === undefined || index >= t.pieces) return (this.#refuse(response, 404, 'unauthorized'), true);
      const expected = index < t.pieces - 1 ? t.pieceBytes : t.size - t.pieceBytes * (t.pieces - 1);
      if (raw.length !== expected || raw.length > APP_LINK_MAX_PIECE_BYTES)
        return (this.#refuse(response, 400, 'unauthorized'), true);
      if (t.spill !== null) {
        await writeFile(path.join(t.spill, String(index)), raw);
        t.held.set(index, Buffer.alloc(0));
      } else {
        t.held.set(index, Buffer.from(raw));
      }
      this.#send(response, 200, null);
      return true;
    }
    if (method === 'POST' && (m = /^\/app\/transfers\/([^/]+)\/complete$/.exec(route)) !== null) {
      const t = this.transfers.get(`${installId}:${m[1] ?? ''}`);
      if (t === undefined) return (this.#refuse(response, 404, 'unauthorized'), true);
      for (let i = 0; i < t.pieces; i += 1)
        if (!t.held.has(i)) return (this.#refuse(response, 409, 'unauthorized'), true);
      if (t.spill !== null) {
        // Joined on disk a piece at a time, its SHA-256 and size checked as it goes.
        const joined = `${t.spill}.bin`;
        const hash = createHash('sha256');
        let size = 0;
        await writeFile(joined, Buffer.alloc(0));
        for (let i = 0; i < t.pieces; i += 1) {
          const piece = await readFile(path.join(t.spill, String(i)));
          hash.update(piece);
          size += piece.length;
          await appendFile(joined, piece);
        }
        await rm(t.spill, { recursive: true, force: true });
        if (size !== t.size || hash.digest('base64url') !== t.sha256)
          return (this.#refuse(response, 409, 'unauthorized'), true);
        t.completeFile = joined;
        this.#send(response, 200, null);
        return true;
      }
      const whole = Buffer.concat(Array.from({ length: t.pieces }, (_, i) => t.held.get(i) as Buffer));
      if (whole.length !== t.size || digest(whole) !== t.sha256)
        return (this.#refuse(response, 409, 'unauthorized'), true);
      t.complete = whole;
      this.#send(response, 200, null);
      return true;
    }
    if (method === 'POST' && route === '/app/jobs/files') {
      const b = json();
      const projectId = String(b['projectId']);
      const link = this.#hub.jobLinks.get(projectId);
      if (link === undefined) return (this.#refuse(response, 404, 'not-linked'), true);
      const t = this.transfers.get(`${installId}:${String(b['transferId'])}`);
      const asked = b['offer'] === true;
      if (
        this.refuseJobFiles !== null &&
        !(asked && this.allowOffers && this.refuseJobFiles.code === 'files-not-permitted')
      )
        return (this.#refuse(response, this.refuseJobFiles.status, this.refuseJobFiles.code), true);
      if (t?.complete === null || t === undefined) return (this.#refuse(response, 404, 'no-such-transfer'), true);
      if (this.refuseJobFiles !== null) {
        const offerId = `offer-${String(this.jobOffers.length + 1)}`;
        this.jobOffers.push({
          offerId,
          installId,
          appProjectId: projectId,
          launchSiteJobId: link.launchSiteJobId,
          name: t.name,
          bytes: t.complete,
        });
        this.#send(response, 200, {
          fileId: `file-offered-${offerId}`,
          launchSiteJobId: link.launchSiteJobId,
          placement: 'offered',
          offerId,
        });
        return true;
      }
      this.jobFiles.push({
        installId,
        appProjectId: projectId,
        launchSiteJobId: link.launchSiteJobId,
        name: t.name,
        mimeType: String(b['mimeType']),
        bytes: t.complete,
      });
      this.#send(response, 200, {
        fileId: `file-${String(this.jobFiles.length)}`,
        launchSiteJobId: link.launchSiteJobId,
        placement: 'placed',
      });
      return true;
    }
    if (method === 'POST' && route === '/app/plugin-builder/stage') {
      const encoded = json()['package'];
      if (typeof encoded !== 'string' || encoded === '') return (this.#refuse(response, 400, 'unauthorized'), true);
      const bytes = Buffer.from(encoded, 'base64');
      if (bytes.length > 8 * 1024 * 1024)
        return (
          this.#send(response, 413, { ok: false, gap: 'too-large', why: 'a package over 8 MiB goes through the page' }),
          true
        );
      if (!(bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04))
        return (
          this.#send(response, 422, { ok: false, gap: 'not-a-package', why: 'the bytes are not an .ahplugin' }),
          true
        );
      if (this.refuseNextStage !== null) {
        const errors = this.refuseNextStage;
        this.refuseNextStage = null;
        this.#send(response, 422, {
          ok: false,
          gap: 'refused',
          why: "the hub's own validation refused the package",
          errors,
        });
        return true;
      }
      this.stagedPlugins.push({ installId, bytes });
      this.#send(response, 200, {
        ok: true,
        state: 'staged',
        pluginId: 'demoplug',
        version: '0.1.0',
        action: 'install',
        warnings: [],
        next: 'Staged, not applied. A platform admin reviews it in Admin › Platform › Plugins and presses Apply & restart; nothing changes for anyone until then.',
      });
      return true;
    }
    if (method === 'POST' && route === '/app/builds') {
      const b = json();
      const named = typeof b['businessId'] === 'string' ? b['businessId'] : null;
      const organizations = this.publishOrganizations;
      if (organizations !== null && (named === null || !organizations.some((org) => org.id === named))) {
        // The plugin's ./builds/request.ts, word for word in shape: the link's code, the reason, the choice.
        this.#send(response, named === null ? 409 : 403, {
          error: {
            code: 'unauthorized',
            message:
              named === null
                ? 'you are in several organizations with Cuck Code on: call again with businessId, one of the organizations listed'
                : 'publish into an organization that has Cuck Code on and that you are a member of',
            reason: named === null ? 'choose-organization' : 'not-a-member',
            organizations,
          },
        });
        return true;
      }
      const publishId = this.openPublish(installId, String(b['projectId']), String(b['title']));
      this.publishBusiness.set(publishId, named);
      this.#send(response, 200, { publishId });
      return true;
    }
    if (method === 'POST' && (m = /^\/app\/builds\/([0-9a-f-]{36})\/failed$/.exec(route)) !== null) {
      const publishId = m[1] ?? '';
      const asked = this.publishRequests.get(publishId);
      if (asked?.installId !== installId) return (this.#refuse(response, 404, 'unauthorized'), true);
      const b = json();
      this.failedBuilds.set(publishId, { code: String(b['code']), message: String(b['message']) });
      this.#send(response, 200, null);
      return true;
    }
    if (method === 'POST' && (m = /^\/app\/builds\/([0-9a-f-]{36})$/.exec(route)) !== null) {
      const publishId = m[1] ?? '';
      const asked = this.publishRequests.get(publishId);
      const t = this.transfers.get(`${installId}:${String(json()['transferId'])}`);
      if (asked?.installId !== installId) return (this.#refuse(response, 404, 'unauthorized'), true);
      if (t === undefined || (t.complete === null && t.completeFile === null))
        return (this.#refuse(response, 409, 'unauthorized'), true);
      if (this.refuseNextBuild !== null) {
        const { status, code, details } = this.refuseNextBuild;
        this.refuseNextBuild = null;
        this.#send(response, status, { error: { code, message: code, ...(details === undefined ? {} : { details }) } });
        return true;
      }
      const dir = path.join(this.#scratch, `build-${publishId}`);
      await mkdir(dir, { recursive: true });
      const archive = t.completeFile ?? path.join(dir, 'build.zip');
      if (t.complete !== null) await writeFile(archive, t.complete);
      await extractZip(
        archive,
        path.join(dir, 'site'),
        { maxEntries: 20_000, maxBytes: 512 * 1024 * 1024, maxRatio: 200 },
        () => true,
      );
      const files = new Map<string, Buffer>();
      const walk = async (rel: string): Promise<void> => {
        const { readdir } = await import('node:fs/promises');
        for (const entry of await readdir(path.join(dir, 'site', rel), { withFileTypes: true })) {
          const child = rel === '' ? entry.name : `${rel}/${entry.name}`;
          if (entry.isDirectory()) await walk(child);
          else files.set(child, await readFile(path.join(dir, 'site', child)));
        }
      };
      if (this.readBuildFiles) await walk('');
      const buildId = randomUUID();
      this.builds.push({
        publishId,
        buildId,
        version: 1,
        files,
        siteDir: path.join(dir, 'site'),
        zipBytes: t.size,
        pieces: t.pieces,
      });
      this.#send(response, 200, { buildId, version: 1, url: `/api/plugins/acme/p/${buildId}` });
      return true;
    }
    if (method === 'GET' && (m = /^\/app\/imports\/([0-9a-f-]{36})$/.exec(route)) !== null) {
      const imp = this.imports.get(m[1] ?? '');
      if (imp?.installId !== installId) return (this.#refuse(response, 404, 'unauthorized'), true);
      this.#send(response, 200, this.manifestOf(imp));
      return true;
    }
    if (
      method === 'GET' &&
      (m = /^\/app\/imports\/([0-9a-f-]{36})\/files\/(\d+)\/pieces\/(\d+)$/.exec(route)) !== null
    ) {
      const imp = this.imports.get(m[1] ?? '');
      const index = Number(m[2]);
      const piece = Number(m[3]);
      const file = imp?.files[index];
      if (imp?.installId !== installId || file === undefined)
        return (this.#refuse(response, 404, 'unauthorized'), true);
      const log = (status: number) => this.pieceLog.push({ importId: imp.importId, index, piece, status });
      if (this.failNextPiece?.index === index && this.failNextPiece.piece === piece) {
        this.failNextPiece = null;
        log(503);
        return (this.#refuse(response, 503, 'unavailable'), true);
      }
      let bytes = file.bytes.subarray(piece * imp.pieceBytes, (piece + 1) * imp.pieceBytes);
      if (this.corruptFile === index) bytes = Buffer.from(bytes.map((byte) => byte ^ 0x5a));
      if (this.shortNextPiece?.index === index && this.shortNextPiece.piece === piece) {
        this.shortNextPiece = null;
        bytes = bytes.subarray(0, Math.max(0, bytes.length - 7));
      }
      this.largestBody = Math.max(this.largestBody, bytes.length);
      log(200);
      response.writeHead(200, { 'content-type': 'application/octet-stream' }).end(bytes);
      return true;
    }
    if (method === 'POST' && (m = /^\/app\/imports\/([0-9a-f-]{36})\/done$/.exec(route)) !== null) {
      const imp = this.imports.get(m[1] ?? '');
      if (imp?.installId !== installId) return (this.#refuse(response, 404, 'unauthorized'), true);
      const b = json();
      imp.state = b['ok'] === true ? 'delivered' : 'failed';
      this.importDone.set(imp.importId, {
        ok: b['ok'] === true,
        ...(typeof b['appProjectId'] === 'string' ? { appProjectId: b['appProjectId'] } : {}),
        ...(typeof b['reason'] === 'string' ? { reason: b['reason'] } : {}),
      });
      this.#send(response, 200, null);
      return true;
    }
    return false;
  }

  get installIds(): string[] {
    return [...this.#hub.installs.keys()];
  }
}
