/**
 * Sync and collect (A3.5; DESIGN § Git as a service › Where the repository lives; machines design "workers get a
 * synced copy, writes come back only through an explicit collect"): a lease's worker folder becomes a clone of a
 * project branch, and the worker's commits come back to the hub through `CuckGitService.collect`, the single sink
 * (server/features/git/collect.ts decides whether the branch moves).
 *
 * The bytes never ride the worker socket. Each transfer is a git bundle in the repository's own `.git/` (never in
 * the working tree, so `git status` never shows it), a random id and a bearer token (32 bytes, only its SHA-256
 * kept), and lives while its transfer does — at most `TRANSFER_TTL_MS`, and only while its lease is open:
 *
 *   GET /v1/machines/transfers/:id                    the clone's bundle; `Range: bytes=N-` resumes
 *   PUT /v1/machines/transfers/:id?offset=N           the collect's bundle, in parts of at most 8 MiB; 409 + the
 *                                                     offset the hub holds when they disagree
 *
 * An unknown id, a wrong token, an expired transfer and the wrong method all answer 404 alike. Only the lease's
 * holder syncs or collects, and each is written to the lease's tool audit (`sync.clone` / `sync.collect`, the
 * branch as the target) before it is sent, like every call on a lease.
 *
 * A lease RELAYED through AutoHUB (L.20, cc232) has no road to this app's HTTPS: its bundle rides the worker
 * connection itself instead (tool-host 1.3 transfer in frames: `xfer.*` frames of at most 64 KiB, numbered,
 * resumable, a SHA-256 per transfer), with the same audit, the same size cap and the same checks of what arrived.
 * The LAN road keeps the HTTPS fetch.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { confinedDir, openConfined } from '../../../packages/tool-host/src/node/transfer-file.ts';
import type { LaneResult } from '../../../packages/tool-host/src/protocol/worker-frames.ts';
import type { TransferOrder, TransferResult } from '../../../packages/tool-host/src/protocol/worker.ts';
import type { XferBytes } from '../../../packages/tool-host/src/wire/worker-hub.ts';
import type { XferIncoming } from '../../../packages/tool-host/src/wire/worker-xfer.ts';
import type { CuckGitService, Collected } from '../git/service.ts';
import type { MachinesDb } from './repo.ts';
import { MachineRefusal, type Actor, type MachinesService } from './service.ts';

export const TRANSFER_TTL_MS = 30 * 60 * 1000;
export const COLLECT_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const PART_MAX_BYTES = 8 * 1024 * 1024;
/** Where bundles wait, inside the repository's own `.git/` (the sandbox's mount on a server, never the tree). */
export const SEGMENTS = ['.git', 'cuck-transfers'] as const;

/** A worker's transfer failed (its answer, or a bundle that did not arrive intact). */
export class TransferRefused extends Error {
  override readonly name = 'TransferRefused';
}

interface Transfer {
  readonly id: string;
  readonly kind: TransferOrder['kind'];
  readonly tokenHash: Buffer;
  /** Who it belongs to: an open lease (sync, collect, lanes), or a connected device (its working trees, D4). */
  readonly leaseId: string | null;
  readonly machineId: string | null;
  readonly dir: string;
  readonly name: string;
  readonly expiresAt: number;
  /** clone: the bundle's size; collect: the bytes received so far. */
  size: number;
  busy: boolean;
}

const hash = (token: string): Buffer => createHash('sha256').update(token).digest();
export const bundleName = (): string => `${randomBytes(12).toString('hex')}.bundle`;
export const relative = (name: string): string => [...SEGMENTS, name].join('/');

export async function digest(dir: string, name: string): Promise<{ size: number; sha256: string }> {
  const handle = await openConfined(dir, name, 'read');
  const sum = createHash('sha256');
  let size = 0;
  try {
    for await (const chunk of handle.createReadStream({ autoClose: false }) as AsyncIterable<Buffer>) {
      size += chunk.byteLength;
      sum.update(chunk);
    }
  } finally {
    await handle.close();
  }
  return { size, sha256: sum.digest('hex') };
}

/** A collected bundle arriving in frames, appended to `dir/name` as it comes (the size cap is the order's). */
async function keepBundle(incoming: XferIncoming, dir: string, name: string): Promise<void> {
  const handle = await openConfined(dir, name, 'append');
  try {
    for await (const chunk of incoming) await handle.write(chunk);
  } finally {
    await handle.close();
  }
}

export class MachineSync {
  readonly #machines: MachinesService;
  readonly #db: MachinesDb;
  readonly #now: () => Date;
  readonly #transfers = new Map<string, Transfer>();

  constructor(options: { readonly machines: MachinesService; readonly db: MachinesDb; readonly now: () => Date }) {
    this.#machines = options.machines;
    this.#db = options.db;
    this.#now = options.now;
  }

  #lease(actor: Actor, leaseId: string) {
    const live = this.#machines.liveLease(leaseId);
    if (live === undefined) throw new MachineRefusal('not_found', 'No such open lease.');
    if (live.lease.userId !== actor.userId)
      throw new MachineRefusal('forbidden', 'Only the lease’s holder syncs or collects through it.');
    if (!live.link.connected) throw new MachineRefusal('offline', 'The machine is not connected.');
    return live;
  }

  /**
   * L.20: whether the lease's bundles ride its connection (relayed through AutoHUB: its agent cannot reach this app's
   * HTTPS) rather than the transfer routes below. The LAN road and a paired worker keep the HTTPS fetch.
   */
  #inFrames(leaseId: string): boolean {
    return this.#machines.roadOfLease(leaseId) === 'relay';
  }

  async #audit(leaseId: string, tool: string, target: string): Promise<string> {
    const row = await this.#db
      .insertInto('machine_tool_audit')
      .values({ lease_id: leaseId, tool, target: target.slice(0, 300), ok: null })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async #audited(auditId: string, ok: boolean): Promise<void> {
    await this.#db.updateTable('machine_tool_audit').set({ ok }).where('id', '=', auditId).execute();
  }

  #open(kind: Transfer['kind'], leaseId: string | null, dir: string, name: string, size: number, machineId?: string) {
    const id = randomBytes(18).toString('base64url');
    const token = randomBytes(32).toString('base64url');
    const transfer: Transfer = {
      id,
      kind,
      tokenHash: hash(token),
      leaseId,
      machineId: machineId ?? null,
      dir,
      name,
      expiresAt: this.#now().getTime() + TRANSFER_TTL_MS,
      size,
      busy: false,
    };
    this.#transfers.set(id, transfer);
    return { transfer, token, path: `/v1/machines/transfers/${id}` };
  }

  async #close(transfer: Transfer): Promise<void> {
    this.#transfers.delete(transfer.id);
    await unlink(path.join(transfer.dir, transfer.name)).catch(() => undefined);
  }

  /** Makes the lease's worker folder (holding no repository yet) a clone of `branch` at its current commit. */
  async sync(
    actor: Actor,
    leaseId: string,
    target: { git: CuckGitService; branch: string },
  ): Promise<{ head: string }> {
    const { link } = this.#lease(actor, leaseId);
    return this.cloneTo(actor, leaseId, target, 'sync.clone', (order, bytes) =>
      bytes === null ? link.transfer(leaseId, order) : link.transferInFrames(leaseId, order, bytes),
    );
  }

  /**
   * The explicit collect: the worker bundles `base..branch` (`base`: the commit it was synced at), and the hub's git
   * service lets the new commits in or refuses them (a GitServiceError), changing nothing then.
   */
  async collect(
    actor: Actor,
    leaseId: string,
    target: { git: CuckGitService; branch: string; base: string },
  ): Promise<Collected> {
    const { link } = this.#lease(actor, leaseId);
    return this.collectFrom(actor, leaseId, target, 'sync.collect', (order, bytes) =>
      bytes === null ? link.transfer(leaseId, order) : link.transferInFrames(leaseId, order, bytes),
    );
  }

  /**
   * A clone of `branch` on the lease's worker, sent by `send` (1.2's `transfer`, or 1.3's `lane.clone`: ./lanes-on-
   * workers.ts). The bundle is served once over the hub's HTTPS, audited as `tool` before it is sent; on a relayed
   * lease `bytes` carries it over the connection instead (and the order's path and token are empty).
   */
  async cloneTo(
    actor: Actor,
    leaseId: string,
    target: { git: CuckGitService; branch: string },
    tool: string,
    send: (
      order: Extract<TransferOrder, { kind: 'clone' }>,
      bytes: XferBytes | null,
    ) => Promise<TransferResult | LaneResult>,
  ): Promise<{ head: string }> {
    const { lease } = this.#lease(actor, leaseId);
    const dir = await confinedDir(target.git.repoRoot, SEGMENTS);
    const name = bundleName();
    const auditId = await this.#audit(lease.id, tool, target.branch);
    let transfer: Transfer | null = null;
    try {
      const { head } = await target.git.bundleBranch(target.branch, relative(name));
      const { size, sha256 } = await digest(dir, name);
      let result: TransferResult | LaneResult;
      if (this.#inFrames(lease.id)) {
        const handle = await openConfined(dir, name, 'read');
        try {
          result = await send(
            { kind: 'clone', path: '', token: '', branch: target.branch, head, size, sha256 },
            { send: handle.createReadStream({ autoClose: false }) as AsyncIterable<Buffer> },
          );
        } finally {
          await handle.close();
        }
      } else {
        const opened = this.#open('clone', lease.id, dir, name, size);
        transfer = opened.transfer;
        result = await send(
          { kind: 'clone', path: opened.path, token: opened.token, branch: target.branch, head, size, sha256 },
          null,
        );
      }
      if (!result.ok) throw new TransferRefused(result.error);
      if (result.head !== head) throw new TransferRefused('the worker’s clone is not at the synced commit');
      await this.#audited(auditId, true);
      return { head };
    } catch (error) {
      await this.#audited(auditId, false);
      throw error;
    } finally {
      if (transfer !== null) await this.#close(transfer);
      else await unlink(path.join(dir, name)).catch(() => undefined);
    }
  }

  /** The worker's commits on `branch` past `base`, sent for by `send` and let in (or not) by the git service. */
  async collectFrom(
    actor: Actor,
    leaseId: string,
    target: { git: CuckGitService; branch: string; base: string },
    tool: string,
    send: (
      order: Extract<TransferOrder, { kind: 'collect' }>,
      bytes: XferBytes | null,
    ) => Promise<TransferResult | LaneResult>,
  ): Promise<Collected> {
    const { lease } = this.#lease(actor, leaseId);
    const dir = await confinedDir(target.git.repoRoot, SEGMENTS);
    const name = bundleName();
    await (await openConfined(dir, name, 'create')).close();
    const framed = this.#inFrames(lease.id);
    const opened = framed ? null : this.#open('collect', lease.id, dir, name, 0);
    const auditId = await this.#audit(lease.id, tool, target.branch);
    try {
      const order = {
        kind: 'collect' as const,
        path: opened?.path ?? '',
        token: opened?.token ?? '',
        branch: target.branch,
        base: target.base,
        maxBytes: COLLECT_MAX_BYTES,
      };
      const result = await send(
        order,
        framed ? { maxBytes: COLLECT_MAX_BYTES, receive: (incoming) => keepBundle(incoming, dir, name) } : null,
      );
      if (!result.ok) throw new TransferRefused(result.error);
      let collected: Collected = { head: target.base, commits: [] };
      if (result.head !== target.base) {
        const got = await digest(dir, name);
        if (got.size === 0 || got.size !== result.size || got.sha256 !== result.sha256)
          throw new TransferRefused('the collected bundle did not arrive intact');
        collected = await target.git.collect({ bundle: relative(name), branch: target.branch, expected: target.base });
      }
      await this.#audited(auditId, true);
      return collected;
    } catch (error) {
      await this.#audited(auditId, false);
      throw error;
    } finally {
      if (opened !== null) await this.#close(opened.transfer);
      else await unlink(path.join(dir, name)).catch(() => undefined);
    }
  }

  /**
   * A transfer for a DEVICE's working tree (devices D4, ./trees/devices.ts): the bundle at `dir/name` served once
   * (`clone`) or received (`collect`) over the same routes, valid while the device stays connected and at most
   * TRANSFER_TTL_MS. `close` ends it and deletes the file.
   */
  openDeviceTransfer(
    machineId: string,
    kind: Transfer['kind'],
    dir: string,
    name: string,
    size: number,
  ): { readonly path: string; readonly token: string; close(): Promise<void> } {
    const opened = this.#open(kind, null, dir, name, size, machineId);
    return { path: opened.path, token: opened.token, close: () => this.#close(opened.transfer) };
  }

  /** The transfer `id` if `request` holds its token, its lease is open (or its device connected) and it has not expired; else null. */
  #authorised(id: string, request: FastifyRequest, kind: Transfer['kind']): Transfer | null {
    const transfer = this.#transfers.get(id);
    const header = request.headers.authorization ?? '';
    if (transfer?.kind !== kind || !header.startsWith('Bearer ')) return null;
    const presented = hash(header.slice(7));
    if (!timingSafeEqual(presented, transfer.tokenHash)) return null;
    if (transfer.expiresAt < this.#now().getTime()) return null;
    if (transfer.leaseId !== null && this.#machines.liveLease(transfer.leaseId) === undefined) return null;
    if (transfer.machineId !== null && !this.#machines.isConnected(transfer.machineId)) return null;
    if (transfer.leaseId === null && transfer.machineId === null) return null;
    return transfer;
  }

  /** The two transfer routes (machines/module.ts registers them with the worker endpoint). */
  routes(fastify: FastifyInstance): void {
    const missing = (reply: FastifyReply) => reply.code(404).send({ error: 'not_found' });
    fastify.get<{ Params: { id: string } }>('/v1/machines/transfers/:id', async (request, reply) => {
      const transfer = this.#authorised(request.params.id, request, 'clone');
      if (transfer === null) return missing(reply);
      const range = /^bytes=(\d+)-$/.exec(request.headers.range ?? '');
      const start = range === null ? 0 : Number(range[1]);
      if (start >= transfer.size) return reply.code(416).send({ error: 'range' });
      const handle = await openConfined(transfer.dir, transfer.name, 'read');
      reply
        .code(start > 0 ? 206 : 200)
        .header('content-type', 'application/octet-stream')
        .header('content-length', String(transfer.size - start));
      if (start > 0)
        reply.header('content-range', `bytes ${String(start)}-${String(transfer.size - 1)}/${String(transfer.size)}`);
      return reply.send(handle.createReadStream({ start }));
    });
    fastify.put<{ Params: { id: string }; Querystring: { offset?: string } }>(
      '/v1/machines/transfers/:id',
      { bodyLimit: PART_MAX_BYTES + 1024 },
      async (request, reply) => {
        const transfer = this.#authorised(request.params.id, request, 'collect');
        if (transfer === null) return missing(reply);
        const body = request.body;
        if (!(body instanceof Uint8Array) || body.byteLength === 0 || body.byteLength > PART_MAX_BYTES)
          return reply.code(400).send({ error: 'send a part as application/octet-stream' });
        if (transfer.busy || Number(request.query.offset) !== transfer.size)
          return reply.code(409).send({ received: transfer.size });
        if (transfer.size + body.byteLength > COLLECT_MAX_BYTES) return reply.code(413).send({ error: 'too_big' });
        transfer.busy = true;
        try {
          const handle = await openConfined(transfer.dir, transfer.name, 'append');
          try {
            await handle.write(body);
          } finally {
            await handle.close();
          }
          transfer.size += body.byteLength;
        } finally {
          transfer.busy = false;
        }
        return reply.send({ received: transfer.size });
      },
    );
  }
}
