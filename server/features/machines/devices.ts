/**
 * Machines as devices (2026-11-28; ./migrations/0011_machine_devices.sql, docs/architecture/machines.md §
 * Devices). A `machines` row is one CONNECTION (an SSH machine, an AutoHUB agent, a paired worker); a device is the
 * computer itself:
 *
 *  - every connection that reaches it (`routes`, the first used by default), so a machine reached over SSH today and
 *    paired as a worker tomorrow is ONE machine on the screen and to the agent;
 *  - what it is (`kind`), what it runs on (`runsOn`, a VM's or a container's host, with its `guestId` there), what it
 *    is for (`role`) and its hardware (measured over a connection, or typed): the network's layout as the agent reads
 *    it (`list_machines`' `layout`).
 *
 * MATCHING (`assignRoutes`, pure): a connection with no device joins the ONE device whose connections share a LAN
 * address with it and claim no other hostname; otherwise it gets a device of its own, named after it. A person's
 * move or separation pins the connection: matching never moves it again. What is matched on is what the app knows of
 * each connection (./tool-port.ts `identityOf`'s facts): an SSH machine's address (its given name is a label, not a
 * hostname), an agent's reported hostname and LAN addresses. Default and empty hostnames claim nothing.
 */
import { randomUUID } from 'node:crypto';
import type {
  CreateMachineDeviceRequest,
  MachineDevice,
  MachineDeviceKind,
  MachineHardware,
  MachineHardwareInput,
  UpdateMachineDeviceRequest,
} from '../../../src/api/contract/index.ts';
import { HttpError } from '../../core/errors.ts';
import type { MachinesDb } from './repo.ts';

/** What the app knows of one connection's identity (absent: not known). */
export interface RouteIdentity {
  readonly machineId: string;
  readonly ownerId: string;
  /** The name it shows (a new device is named after it). */
  readonly name: string;
  /** The hostname the machine itself reports (an agent, the app's own host); absent for an SSH machine's label. */
  readonly hostname?: string;
  readonly addresses?: readonly string[];
}

/** Hostnames that tell machines apart nowhere: empty, loopback names and the distributions' defaults. */
const DEFAULT_HOSTNAMES = new Set([
  '',
  'localhost',
  'localhost.localdomain',
  'local',
  'unknown',
  'debian',
  'ubuntu',
  'raspberrypi',
  'fedora',
  'archlinux',
  'truenas',
]);

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/;

/** An address that names one machine on a network: IPv4, not loopback, link-local or unspecified. */
export function identifyingAddress(address: string): boolean {
  const match = IPV4.exec(address.trim());
  if (match === null) return false;
  const first = Number(match[1]);
  const second = Number(match[2]);
  return !(first === 127 || first === 0 || (first === 169 && second === 254));
}

const hostKey = (hostname: string | undefined): string | null => {
  const host = (hostname ?? '').trim().toLowerCase().replace(/\.$/, '');
  return DEFAULT_HOSTNAMES.has(host) ? null : host;
};

/** Whether two connections are the same machine: a shared identifying address, and no two hostnames that differ. */
export function sameMachine(a: RouteIdentity, b: RouteIdentity): boolean {
  if (a.ownerId !== b.ownerId) return false;
  const hostA = hostKey(a.hostname);
  const hostB = hostKey(b.hostname);
  if (hostA !== null && hostB !== null && hostA !== hostB) return false;
  const addresses = new Set((a.addresses ?? []).filter(identifyingAddress));
  return (b.addresses ?? []).some((address) => identifyingAddress(address) && addresses.has(address));
}

/** What matching decided for the connections with no device yet. */
export interface RouteAssignment {
  /** Join an existing device. */
  readonly joins: readonly { readonly machineId: string; readonly deviceId: string }[];
  /** A device of its own (a new id), named after the connection. */
  readonly creates: readonly {
    readonly machineId: string;
    readonly deviceId: string;
    readonly name: string;
    readonly ownerId: string;
  }[];
}

/**
 * Decides, in order, the device of each connection that has none: the one device whose connections it matches
 * (`sameMachine`), else a new one. A connection given a new device here can be matched by the ones after it.
 */
export function assignRoutes(
  routes: readonly RouteIdentity[],
  membership: ReadonlyMap<string, string>,
  newId: () => string,
): RouteAssignment {
  const deviceOf = new Map(membership);
  const joins: { machineId: string; deviceId: string }[] = [];
  const creates: { machineId: string; deviceId: string; name: string; ownerId: string }[] = [];
  for (const route of routes) {
    if (deviceOf.has(route.machineId)) continue;
    const matched = new Set<string>();
    for (const other of routes) {
      const device = deviceOf.get(other.machineId);
      if (device !== undefined && other.machineId !== route.machineId && sameMachine(route, other)) matched.add(device);
    }
    const [only] = [...matched];
    if (matched.size === 1 && only !== undefined) {
      joins.push({ machineId: route.machineId, deviceId: only });
      deviceOf.set(route.machineId, only);
    } else {
      const deviceId = newId();
      creates.push({
        machineId: route.machineId,
        deviceId,
        name: route.name.slice(0, 80) || route.machineId,
        ownerId: route.ownerId,
      });
      deviceOf.set(route.machineId, deviceId);
    }
  }
  return { joins, creates };
}

/** A new device id, within the column's 60 characters. */
export const newDeviceId = (): string => `device-${randomUUID()}`;

interface DeviceRow {
  readonly id: string;
  readonly owner_id: string;
  readonly name: string;
  readonly kind: string;
  readonly runs_on: string | null;
  readonly guest_id: string | null;
  readonly role: string | null;
  readonly hardware: unknown;
}

const KINDS = new Set<string>(['unknown', 'physical', 'vm', 'container', 'cloud']);

const hardwareOf = (value: unknown): MachineHardware | null => {
  if (value === null || value === undefined) return null;
  const parsed = (typeof value === 'string' ? JSON.parse(value) : value) as MachineHardware;
  return parsed;
};

/** Typed hardware as stored: what was given, the rest unknown, not a measurement. */
export const typedHardware = (input: MachineHardwareInput): MachineHardware => ({
  cpu: input.cpu ?? null,
  cores: input.cores ?? null,
  threads: input.threads ?? null,
  memoryGiB: input.memoryGiB ?? null,
  gpus: input.gpus ?? [],
  storage: input.storage ?? [],
  os: input.os ?? null,
  measuredAt: null,
});

/**
 * The hardware read by `HARDWARE_PROBE` (one "key: value" per line); unknown keys and blank values are left out. Pure.
 */
export function parseHardware(output: string, measuredAt: Date): MachineHardware {
  const facts = new Map<string, string>();
  for (const line of output.split('\n')) {
    const at = line.indexOf(':');
    if (at <= 0) continue;
    const value = line.slice(at + 1).trim();
    if (value !== '') facts.set(line.slice(0, at).trim(), value);
  }
  const int = (key: string): number | null => {
    const value = Number.parseInt(facts.get(key) ?? '', 10);
    return Number.isFinite(value) && value > 0 ? value : null;
  };
  const list = (key: string): string[] =>
    (facts.get(key) ?? '')
      .split(';')
      .map((item) => item.trim().replace(/\s+/g, ' '))
      .filter((item) => item !== '')
      .slice(0, 16);
  const [sockets, perSocket] = (facts.get('sockets_cores') ?? '').split('x').map((part) => Number.parseInt(part, 10));
  const cores =
    sockets !== undefined && perSocket !== undefined && sockets > 0 && perSocket > 0 ? sockets * perSocket : null;
  const memory = Number.parseFloat(facts.get('memory_gib') ?? '');
  return {
    cpu: facts.get('cpu') ?? null,
    cores,
    threads: int('threads'),
    memoryGiB: Number.isFinite(memory) && memory > 0 ? memory : null,
    gpus: list('gpu'),
    storage: list('disks'),
    os: facts.get('os') ?? null,
    measuredAt: measuredAt.toISOString(),
  };
}

/**
 * Read-only hardware facts in POSIX sh, for Linux and FreeBSD (one "key: value" per line; `parseHardware` reads them).
 * Run as one shell command over the chosen connection.
 */
export const HARDWARE_PROBE = [
  'if [ "$(uname -s)" = FreeBSD ]; then',
  '  echo "os: FreeBSD $(freebsd-version 2>/dev/null) $(opnsense-version 2>/dev/null)";',
  '  echo "cpu: $(sysctl -n hw.model)"; echo "threads: $(sysctl -n hw.ncpu)";',
  '  echo "memory_gib: $(( $(sysctl -n hw.physmem) / 1073741824 ))"; echo "disks: $(sysctl -n kern.disks | tr " " ";")";',
  'else',
  '  . /etc/os-release 2>/dev/null; echo "os: ${PRETTY_NAME:-$(uname -s)} (kernel $(uname -r))";',
  "  echo \"cpu: $(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2- | sed 's/^ //')\";",
  '  echo "threads: $(nproc 2>/dev/null)";',
  '  echo "sockets_cores: $(lscpu 2>/dev/null | awk -F: \'/^Socket\\(s\\)/{s=$2} /^Core\\(s\\) per socket/{c=$2} END{gsub(/ /,"",s); gsub(/ /,"",c); print s"x"c}\')";',
  '  echo "memory_gib: $(awk \'/MemTotal/{printf "%.0f", $2/1048576}\' /proc/meminfo)";',
  "  echo \"gpu: $( (command -v nvidia-smi >/dev/null && nvidia-smi --query-gpu=name,memory.total --format=csv,noheader 2>/dev/null | tr '\\n' ';'); (command -v lspci >/dev/null && lspci 2>/dev/null | grep -iE 'vga|3d controller' | grep -iv nvidia | sed 's/^[0-9a-f:.]* //' | tr '\\n' ';') )\";",
  '  echo "disks: $(lsblk -dno NAME,SIZE,MODEL,TYPE 2>/dev/null | awk \'$NF=="disk" && $2 != "0B"{$NF=""; print}\' | tr \'\\n\' \';\')";',
  'fi',
].join('\n');

/**
 * `HARDWARE_PROBE` as one command any login shell runs (2026-11-28: the router's csh could not parse the probe's
 * `if … fi` and it "ended with 1"): the script travels as base64 and runs in `sh`.
 */
export const HARDWARE_PROBE_COMMAND = `echo ${Buffer.from(HARDWARE_PROBE, 'utf8').toString('base64')} | base64 -d | sh`;

export class MachineDevices {
  readonly #db: MachinesDb;
  readonly #now: () => Date;
  readonly #newId: () => string;

  constructor(db: MachinesDb, now: () => Date, newId: () => string = newDeviceId) {
    this.#db = db;
    this.#now = now;
    this.#newId = newId;
  }

  /** Gives every connection with no device its device (`assignRoutes`). Idempotent: a second run writes nothing. */
  async reconcile(routes: readonly RouteIdentity[]): Promise<void> {
    if (routes.length === 0) return;
    const membership = await this.#membership();
    if (routes.every((route) => membership.has(route.machineId))) return;
    const { joins, creates } = assignRoutes(routes, membership, this.#newId);
    const now = this.#now();
    for (const made of creates) {
      await this.#db
        .insertInto('machine_devices')
        .values({ id: made.deviceId, owner_id: made.ownerId, name: made.name, created_at: now, updated_at: now })
        .execute();
      await this.#addRoute(made.deviceId, made.machineId, false);
    }
    for (const join of joins) await this.#addRoute(join.deviceId, join.machineId, false);
  }

  /** The owner's devices, each with the connections of `liveMachineIds` it holds (the rest are gone for now). */
  async list(ownerId: string, liveMachineIds: readonly string[]): Promise<MachineDevice[]> {
    const live = new Set(liveMachineIds);
    const rows = (await this.#db
      .selectFrom('machine_devices')
      .selectAll()
      .where('owner_id', '=', ownerId)
      .orderBy('name')
      .execute()) as unknown as DeviceRow[];
    const routes = await this.#db
      .selectFrom('machine_device_routes')
      .select(['machine_id', 'device_id', 'position'])
      .orderBy('position')
      .orderBy('machine_id')
      .execute();
    return rows.map((row) =>
      deviceOf(
        row,
        routes
          .filter((route) => route.device_id === row.id && live.has(route.machine_id))
          .map((route) => route.machine_id),
      ),
    );
  }

  /** Each connection's device id. */
  async deviceIds(): Promise<ReadonlyMap<string, string>> {
    return this.#membership();
  }

  async get(ownerId: string, deviceId: string, liveMachineIds: readonly string[]): Promise<MachineDevice> {
    const found = (await this.list(ownerId, liveMachineIds)).find((device) => device.id === deviceId);
    if (found === undefined) throw new HttpError('not_found', 'No such machine.');
    return found;
  }

  async create(
    ownerId: string,
    body: CreateMachineDeviceRequest,
    liveMachineIds: readonly string[],
  ): Promise<MachineDevice> {
    const id = this.#newId();
    if (body.runsOn !== undefined && body.runsOn !== null) await this.#checkHost(ownerId, id, body.runsOn);
    const now = this.#now();
    await this.#db
      .insertInto('machine_devices')
      .values({
        id,
        owner_id: ownerId,
        name: body.name.trim(),
        kind: body.kind ?? 'unknown',
        runs_on: body.runsOn ?? null,
        guest_id: body.guestId ?? null,
        role: body.role ?? null,
        created_at: now,
        updated_at: now,
      })
      .execute();
    return this.get(ownerId, id, liveMachineIds);
  }

  async update(
    ownerId: string,
    deviceId: string,
    body: UpdateMachineDeviceRequest,
    liveMachineIds: readonly string[],
  ): Promise<MachineDevice> {
    await this.#own(ownerId, deviceId);
    if (body.runsOn !== undefined && body.runsOn !== null) await this.#checkHost(ownerId, deviceId, body.runsOn);
    await this.#db
      .updateTable('machine_devices')
      .set({
        ...(body.name === undefined ? {} : { name: body.name.trim() }),
        ...(body.kind === undefined ? {} : { kind: body.kind }),
        ...(body.runsOn === undefined ? {} : { runs_on: body.runsOn }),
        ...(body.guestId === undefined ? {} : { guest_id: body.guestId }),
        ...(body.role === undefined ? {} : { role: body.role }),
        ...(body.hardware === undefined
          ? {}
          : { hardware: body.hardware === null ? null : JSON.stringify(typedHardware(body.hardware)) }),
        updated_at: this.#now(),
      })
      .where('id', '=', deviceId)
      .execute();
    return this.get(ownerId, deviceId, liveMachineIds);
  }

  async setHardware(ownerId: string, deviceId: string, hardware: MachineHardware): Promise<void> {
    await this.#own(ownerId, deviceId);
    await this.#db
      .updateTable('machine_devices')
      .set({ hardware: JSON.stringify(hardware), updated_at: this.#now() })
      .where('id', '=', deviceId)
      .execute();
  }

  /** Removes a device with no connection now (what ran on it is then on nothing). */
  async remove(ownerId: string, deviceId: string, liveMachineIds: readonly string[]): Promise<void> {
    const device = await this.get(ownerId, deviceId, liveMachineIds);
    if (device.routes.length > 0)
      throw new HttpError('conflict', 'This machine has connections: move or revoke them first.');
    await this.#db.updateTable('machine_devices').set({ runs_on: null }).where('runs_on', '=', deviceId).execute();
    await this.#db.deleteFrom('machine_device_routes').where('device_id', '=', deviceId).execute();
    await this.#db.deleteFrom('machine_devices').where('id', '=', deviceId).execute();
  }

  /** A person says this connection is this machine: it moves here, pinned (matching never moves it again). */
  async addRoute(
    ownerId: string,
    deviceId: string,
    machineId: string,
    liveMachineIds: readonly string[],
  ): Promise<MachineDevice> {
    await this.#own(ownerId, deviceId);
    if (!liveMachineIds.includes(machineId)) throw new HttpError('not_found', 'No such connection.');
    const from = (await this.#membership()).get(machineId) ?? null;
    await this.#addRoute(deviceId, machineId, true);
    if (from !== null && from !== deviceId) await this.#dropIfEmptyAndBare(from);
    return this.get(ownerId, deviceId, liveMachineIds);
  }

  /** A person says this connection is NOT this machine: it gets a machine of its own, pinned. */
  async separate(
    ownerId: string,
    deviceId: string,
    machineId: string,
    name: string,
    liveMachineIds: readonly string[],
  ): Promise<MachineDevice> {
    await this.#own(ownerId, deviceId);
    if ((await this.#membership()).get(machineId) !== deviceId)
      throw new HttpError('not_found', 'That connection is not on this machine.');
    const id = this.#newId();
    const now = this.#now();
    await this.#db
      .insertInto('machine_devices')
      .values({ id, owner_id: ownerId, name: name.slice(0, 80) || machineId, created_at: now, updated_at: now })
      .execute();
    await this.#addRoute(id, machineId, true);
    return this.get(ownerId, id, liveMachineIds);
  }

  async #membership(): Promise<Map<string, string>> {
    const rows = await this.#db.selectFrom('machine_device_routes').select(['machine_id', 'device_id']).execute();
    return new Map(rows.map((row) => [row.machine_id, row.device_id]));
  }

  async #addRoute(deviceId: string, machineId: string, pinned: boolean): Promise<void> {
    const last = await this.#db
      .selectFrom('machine_device_routes')
      .select((eb) => eb.fn.max('position').as('position'))
      .where('device_id', '=', deviceId)
      .executeTakeFirst();
    const position = (last?.position ?? -1) + 1;
    await this.#db.deleteFrom('machine_device_routes').where('machine_id', '=', machineId).execute();
    await this.#db
      .insertInto('machine_device_routes')
      .values({ machine_id: machineId, device_id: deviceId, position, pinned })
      .execute();
  }

  /** A device a move left with no connection and nothing said about it (matching made it) goes. */
  async #dropIfEmptyAndBare(deviceId: string): Promise<void> {
    const left = await this.#db
      .selectFrom('machine_device_routes')
      .select('machine_id')
      .where('device_id', '=', deviceId)
      .executeTakeFirst();
    if (left !== undefined) return;
    const row = (await this.#db
      .selectFrom('machine_devices')
      .selectAll()
      .where('id', '=', deviceId)
      .executeTakeFirst()) as DeviceRow | undefined;
    if (row === undefined) return;
    const said =
      row.kind !== 'unknown' ||
      row.runs_on !== null ||
      row.guest_id !== null ||
      row.role !== null ||
      row.hardware !== null;
    const hosts = await this.#db
      .selectFrom('machine_devices')
      .select('id')
      .where('runs_on', '=', deviceId)
      .executeTakeFirst();
    if (said || hosts !== undefined) return;
    await this.#db.deleteFrom('machine_devices').where('id', '=', deviceId).execute();
  }

  async #own(ownerId: string, deviceId: string): Promise<DeviceRow> {
    const row = (await this.#db
      .selectFrom('machine_devices')
      .selectAll()
      .where('id', '=', deviceId)
      .executeTakeFirst()) as DeviceRow | undefined;
    if (row?.owner_id !== ownerId) throw new HttpError('not_found', 'No such machine.');
    return row;
  }

  /** `hostId` may host `deviceId`: the person's own machine, not itself, and not one that runs on it (no loop). */
  async #checkHost(ownerId: string, deviceId: string, hostId: string): Promise<void> {
    if (hostId === deviceId) throw new HttpError('validation', 'A machine cannot run on itself.');
    let at: string | null = hostId;
    for (let step = 0; at !== null && step < 64; step += 1) {
      const row = (await this.#db
        .selectFrom('machine_devices')
        .select(['id', 'owner_id', 'runs_on'])
        .where('id', '=', at)
        .executeTakeFirst()) as Pick<DeviceRow, 'id' | 'owner_id' | 'runs_on'> | undefined;
      if (row?.owner_id !== ownerId) throw new HttpError('validation', 'The machine it runs on is not one of yours.');
      if (row.runs_on === deviceId) throw new HttpError('validation', 'That machine runs on this one: no loops.');
      at = row.runs_on;
    }
  }
}

function deviceOf(row: DeviceRow, routes: readonly string[]): MachineDevice {
  return {
    id: row.id,
    name: row.name,
    kind: (KINDS.has(row.kind) ? row.kind : 'unknown') as MachineDeviceKind,
    runsOn: row.runs_on,
    guestId: row.guest_id,
    role: row.role,
    hardware: hardwareOf(row.hardware),
    routes,
  };
}

/** One line of hardware for a model to read ("i9-9900K, 8 cores/16 threads, 126 GiB, RTX 5090 32607 MiB"). */
export function hardwareLine(hardware: MachineHardware | null): string | null {
  if (hardware === null) return null;
  const cpu =
    hardware.cpu === null
      ? null
      : `${hardware.cpu}${hardware.cores !== null || hardware.threads !== null ? ` (${[hardware.cores === null ? null : `${String(hardware.cores)} cores`, hardware.threads === null ? null : `${String(hardware.threads)} threads`].filter((part) => part !== null).join(', ')})` : ''}`;
  const parts = [
    cpu,
    hardware.memoryGiB === null ? null : `${String(hardware.memoryGiB)} GiB RAM`,
    hardware.gpus.length === 0 ? null : `GPU ${hardware.gpus.join(' + ')}`,
    hardware.storage.length === 0 ? null : `disks ${hardware.storage.join(', ')}`,
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join('; ');
}

/**
 * The network as a model reads it: each machine with what runs on it indented under it, its kind, role, hardware and
 * how it is reached. `routeName` names a connection (`ssh`, `AutoHUB agent`, `paired worker`).
 */
export function layoutText(devices: readonly MachineDevice[], routeName: (machineId: string) => string): string {
  const byHost = new Map<string | null, MachineDevice[]>();
  const known = new Set(devices.map((device) => device.id));
  for (const device of devices) {
    const host = device.runsOn !== null && known.has(device.runsOn) ? device.runsOn : null;
    byHost.set(host, [...(byHost.get(host) ?? []), device]);
  }
  const lines: string[] = [];
  const walk = (host: string | null, depth: number): void => {
    for (const device of byHost.get(host) ?? []) {
      const what = [device.kind === 'unknown' ? null : device.kind, device.guestId, device.role].filter(
        (part): part is string => part !== null && part !== '',
      );
      const reach =
        device.routes.length === 0 ? 'no connection now' : `reached by ${device.routes.map(routeName).join(', ')}`;
      const hardware = hardwareLine(device.hardware);
      lines.push(
        `${'  '.repeat(depth)}- ${device.name}${what.length === 0 ? '' : ` (${what.join(', ')})`}: ${reach}${hardware === null ? '' : `; ${hardware}`}`,
      );
      if (depth < 8) walk(device.id, depth + 1);
    }
  };
  walk(null, 0);
  return lines.join('\n');
}
