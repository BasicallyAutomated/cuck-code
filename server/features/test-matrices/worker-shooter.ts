/**
 * Worker shooters (A4.5's remainder; DESIGN.md § Architecture › Multi-machine test runs, Machines view): a matrix
 * cell placed on a PAIRED WORKER is shot there, in the worker's SANDBOX, never on the server host.
 *
 * One run, one place per worker the request names (`workers`: the machine and the project's folder on it, the way a
 * run's worker role names its workdir):
 *  - a Sandbox LEASE as the person who started the matrix (their level on the machine decides; below Sandbox, a
 *    machine without sandboxes, offline or revoked: the place is `unavailable`, with why, and its cells go elsewhere
 *    or are `unplaced`). Every call it makes is in the lease's tool audit.
 *  - the project's branch synced into it (A3.13's protocol 1.3 `lane.clone`, through `MachineSync.cloneTo`, audited as
 *    `matrix.clone`): the worker shoots the branch's COMMIT, which the attempt's note names.
 *  - the worker-side shooter (./shooter-program.ts) written beside it and asked which browsers the
 *    sandbox's image has; that answer is what the matrix places by.
 *  - each shot one `cmd.run` of it in the sandbox (network none, the sandbox user), the PNG read back with `fs.read`
 *    and checked against the size and SHA-256 the shooter reported, then diffed on the hub like any other.
 * When the run ends the shots, the shooter and the synced copy are removed and the lease ends.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { WorkerJobLimits } from '../../../packages/tool-host/src/protocol/worker.ts';
import type { MatrixBrowser } from '../../../src/api/contract/runs.ts';
import { hubCapabilities } from '../fleet/capability.ts';
import type { CuckGitService } from '../git/service.ts';
import type { LeasedHost } from '../machines/leases.ts';
import { atLeast } from '../machines/rules.ts';
import { MachineRefusal, type MachinesService } from '../machines/service.ts';
import type { MachineSync } from '../machines/sync.ts';
import { safetyHeaders } from '../previews/headers.ts';
import type { MatrixMachine } from './plan.ts';
import { encodeOrder, parseReport, shooterScript, type FoundBrowser, type ShooterReport } from './shooter-program.ts';
import type { MatrixActor, MatrixPlace } from './service.ts';
import type { ShotRequest, ShotResult, Shooter } from './shooter.ts';

/** What a worker's shooting lease may use: a browser per shot (the sandbox's profile is the largest within it). */
export const SHOOT_LIMITS: WorkerJobLimits = { memoryBytes: 2 * 1024 * 1024 * 1024, cores: 2 };
const PROBE_MS = 60_000;
const SHOT_MS = 120_000;
/** Bytes per read-back slice when a picture is past one `fs.read` (base64 must fit the command's output). */
const SLICE = 512 * 1024;

/** The project's branch a worker syncs (its folder on the hub has no other way onto the worker). */
export interface MatrixSource {
  readonly git: CuckGitService;
  readonly branch: string;
}

export interface WorkerPlaceRequest {
  readonly machineId: string;
  /** The project's folder on the worker (inside one of its `--root` folders, in its runner's layout). */
  readonly folder: string;
}

export interface WorkerPlaceDeps {
  readonly machines: MachinesService;
  readonly sync: MachineSync;
  readonly actor: MatrixActor;
  readonly matrixId: string;
  readonly name: string;
  /** Null: the project has no branch to sync (the place is unavailable, with why). */
  readonly source: MatrixSource | null;
  readonly limits?: WorkerJobLimits;
}

const firstLine = (error: unknown): string => {
  const text = error instanceof Error ? error.message : String(error);
  return (text.split('\n')[0] ?? text).slice(0, 300);
};

/** The branch the project's folder is on (its `.git/HEAD`), or null (no repository, a detached head). */
export async function currentBranch(dir: string): Promise<string | null> {
  const head = await readFile(path.join(dir, '.git', 'HEAD'), 'utf8').catch(() => null);
  const match = head === null ? null : /^ref: refs\/heads\/(\S+)\s*$/.exec(head);
  return match?.[1] ?? null;
}

interface Ran {
  readonly exitCode: number | null;
  readonly stdout: string;
}

/** One worker's shooter for one matrix run, on its open lease. */
export class WorkerShooter implements Shooter {
  readonly machineId: string;
  readonly machineName: string;
  readonly #lease: LeasedHost;
  readonly #browsers: readonly FoundBrowser[];
  readonly #lane: string;
  readonly #dir: string;
  readonly #synced: string;
  #shots = 0;

  constructor(options: {
    readonly machineId: string;
    readonly machineName: string;
    readonly lease: LeasedHost;
    readonly browsers: readonly FoundBrowser[];
    /** The synced clone's folder name and its commit. */
    readonly lane: string;
    readonly synced: string;
    /** The shooter's own folder in the lease's root. */
    readonly dir: string;
  }) {
    this.machineId = options.machineId;
    this.machineName = options.machineName;
    this.#lease = options.lease;
    this.#browsers = options.browsers;
    this.#lane = options.lane;
    this.#dir = options.dir;
    this.#synced = options.synced;
  }

  browsers(): Promise<readonly MatrixBrowser[]> {
    return Promise.resolve(this.#browsers.map((browser) => browser.name));
  }

  async shoot(request: ShotRequest): Promise<ShotResult> {
    if (!(await this.browsers()).includes(request.browser))
      return { ok: false, reason: `No ${request.browser} in ${this.machineName}’s sandbox.` };
    this.#shots += 1;
    const out = `${this.#dir}/shot-${String(this.#shots)}.png`;
    const ran = await run(
      this.#lease,
      `node ${this.#dir}/shoot.cjs ${encodeOrder({
        kind: 'shoot',
        lane: this.#lane,
        page: request.page,
        browser: request.browser,
        width: request.viewport.width,
        height: request.viewport.height,
        settleMs: request.settleMs,
        out,
        headers: safetyHeaders(),
      })}`,
      SHOT_MS,
      request.signal,
    ).catch((error: unknown) => firstLine(error));
    if (typeof ran === 'string') return { ok: false, reason: `${this.machineName}: ${ran}` };
    const report = parseReport(ran.stdout);
    if (report === null) return { ok: false, reason: `${this.machineName}’s shooter said nothing it could read.` };
    if (!report.ok) return { ok: false, reason: `${this.machineName}: ${report.reason}` };
    if (report.kind !== 'shoot') return { ok: false, reason: `${this.machineName}’s shooter answered out of turn.` };
    const png = await readBack(this.#lease, out, report.bytes, request.signal).catch((error: unknown) =>
      firstLine(error),
    );
    if (typeof png === 'string')
      return { ok: false, reason: `${this.machineName}: the picture did not come back (${png}).` };
    if (png.length !== report.bytes || createHash('sha256').update(png).digest('hex') !== report.sha256)
      return { ok: false, reason: `${this.machineName}: the picture did not arrive intact.` };
    return {
      ok: true,
      png,
      note: `shot on ${this.machineName} in its sandbox with ${report.version} (synced ${this.#synced}), ${String(
        report.bytes,
      )} bytes sha256 ${report.sha256.slice(0, 12)}`,
    };
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}

async function run(lease: LeasedHost, command: string, timeoutMs: number, signal?: AbortSignal): Promise<Ran> {
  const result = await lease.call(
    { id: randomUUID(), tool: 'cmd.run', input: { command, timeoutMs } },
    signal === undefined ? {} : { signal },
  );
  if (!result.ok) throw new Error(JSON.stringify(result.error).slice(0, 300));
  const output = result.output as { exitCode?: number | null; stdout?: string };
  return { exitCode: output.exitCode ?? null, stdout: output.stdout ?? '' };
}

/** The picture's bytes: one `fs.read`, or slices through the sandbox's Node when it is past the read limit. */
async function readBack(lease: LeasedHost, file: string, bytes: number, signal: AbortSignal): Promise<Buffer> {
  const read = await lease.call(
    { id: randomUUID(), tool: 'fs.read', input: { path: file, encoding: 'base64' } },
    { signal },
  );
  if (read.ok) {
    const output = read.output as { content: string; truncated: boolean };
    if (!output.truncated) return Buffer.from(output.content, 'base64');
  }
  const parts: Buffer[] = [];
  for (let offset = 0; offset < bytes; offset += SLICE) {
    const slice = await run(
      lease,
      `node -e "const fs=require('fs');const b=fs.readFileSync(process.argv[1]);process.stdout.write(b.subarray(${String(
        offset,
      )},${String(offset + SLICE)}).toString('base64'))" '${file}'`,
      30_000,
      signal,
    );
    if (slice.exitCode !== 0) throw new Error('a slice of the picture could not be read');
    parts.push(Buffer.from(slice.stdout.trim(), 'base64'));
  }
  return Buffer.concat(parts);
}

/** A worker that cannot shoot at all, by its id only (no machines module, no one to lease it as). */
export function unavailablePlace(machineId: string, why: string): MatrixPlace {
  return unavailable({ id: machineId, name: 'a paired machine', online: false, capabilities: null }, why);
}

/** A place that cannot shoot, with why (the plan says it for every cell that only it would have fitted). */
function unavailable(machine: Omit<MatrixMachine, 'browsers' | 'unavailable'>, why: string): MatrixPlace {
  const shooter: Shooter = {
    machineId: machine.id,
    machineName: machine.name,
    browsers: () => Promise.resolve([]),
    shoot: () => Promise.resolve({ ok: false, reason: why }),
    close: () => Promise.resolve(),
  };
  return { machine: { ...machine, browsers: [], unavailable: why }, shooter };
}

/**
 * The place for one worker for one run: its lease opened, the project synced, the shooter written and asked for its
 * browsers. Never throws: what went wrong is the place's `unavailable`, and what was opened is closed again.
 */
export async function workerPlace(deps: WorkerPlaceDeps, request: WorkerPlaceRequest): Promise<MatrixPlace> {
  const { machines, actor } = deps;
  let record;
  try {
    record = await machines.machine(request.machineId);
  } catch {
    return unavailable(
      { id: request.machineId, name: 'a machine', online: false, capabilities: null },
      'no such machine',
    );
  }
  const base = {
    id: record.id,
    name: record.name,
    online: machines.isConnected(record.id),
    // What the machine reported about itself when it connected (its operating system and architecture).
    capabilities: hubCapabilities({ os: record.os, arch: record.arch, cores: 1, memoryBytes: 0, gpus: [] }),
  };
  if (!base.online) return unavailable(base, 'offline');
  const level = await machines.levelOf(record.id, actor).catch(() => null);
  if (level === null || !atLeast(level.level, 'sandbox'))
    return unavailable(
      base,
      `you may use it up to ${level?.level ?? 'none'} (${level?.reason ?? 'unknown'}), not sandbox`,
    );
  if (!record.sandboxes) return unavailable(base, 'it runs no sandboxes');
  if (deps.source === null) return unavailable(base, 'the project has no branch to sync there');
  const source = deps.source;
  let lease: LeasedHost;
  try {
    lease = await machines.startLease(actor, {
      machineId: record.id,
      level: 'sandbox',
      purpose: `test matrix ${deps.name}`,
      root: request.folder,
      mode: 'ask',
      request: deps.limits ?? SHOOT_LIMITS,
      // The person started the matrix; the worker's own deny list, folder confinement and sandbox still apply.
      onPermission: () => Promise.resolve('allow_once'),
    });
  } catch (error) {
    return unavailable(base, error instanceof MachineRefusal ? error.message : `no lease: ${firstLine(error)}`);
  }
  const short = deps.matrixId.replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
  const lane = `matrix-${short}`;
  const dir = `.matrix-${short}`;
  const end = async (): Promise<void> => {
    // The synced copy sits in the worker's data folder (a dot folder whose name is its brand's): found, not named.
    await run(
      lease,
      `rm -rf '${dir}'; for d in .[!.]* *; do [ -d "$d/lanes/${lane}" ] && rm -rf "$d/lanes/${lane}"; done; true`,
      30_000,
      AbortSignal.timeout(35_000),
    ).catch(() => undefined);
    await machines.endLease(lease.lease.id, actor, 'done').catch(() => undefined);
  };
  try {
    const live = machines.liveLease(lease.lease.id);
    if (live === undefined) throw new Error('the lease closed at once');
    const { head } = await deps.sync.cloneTo(actor, lease.lease.id, source, 'matrix.clone', (order) =>
      live.link.lane(lease.lease.id, {
        type: 'lane.clone',
        laneId: lane,
        path: order.path,
        token: order.token,
        branch: order.branch,
        folder: lane,
        base: order.head,
        head: order.head,
        size: order.size,
        sha256: order.sha256,
      }),
    );
    const written = await lease.call({
      id: randomUUID(),
      tool: 'fs.write',
      input: { path: `${dir}/shoot.cjs`, content: shooterScript(), baseEtag: null },
    });
    if (!written.ok)
      throw new Error(`the shooter could not be written: ${JSON.stringify(written.error).slice(0, 200)}`);
    const listed = await run(lease, `node ${dir}/shoot.cjs ${encodeOrder({ kind: 'list' })}`, PROBE_MS);
    const report: ShooterReport | null = parseReport(listed.stdout);
    if (report === null || !report.ok || report.kind !== 'list')
      throw new Error(
        report !== null && !report.ok ? report.reason : 'its sandbox has no Node to run the shooter with',
      );
    if (report.browsers.length === 0) throw new Error('its sandbox has no browser to shoot with');
    const shooter = new WorkerShooter({
      machineId: record.id,
      machineName: record.name,
      lease,
      browsers: report.browsers,
      lane,
      synced: `${source.branch} at ${head.slice(0, 7)}`,
      dir,
    });
    return {
      machine: { ...base, browsers: await shooter.browsers(), unavailable: null },
      shooter,
      finish: end,
    };
  } catch (error) {
    await end();
    return unavailable(base, firstLine(error));
  }
}
