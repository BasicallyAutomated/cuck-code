/**
 * Pairing and the device key (A3.1; the handshake is packages/tool-host/src/wire/worker-auth.ts). Security-critical:
 *
 * - A pairing code is 8 characters from a 32-character alphabet (40 bits), made by the machine's future owner while
 *   signed in, shown once, kept only as its SHA-256, valid for 10 minutes and usable ONCE: it is consumed by a
 *   single conditional UPDATE, so two workers racing with one code cannot both pair. At most 5 live codes per person.
 * - Pairing also proves the worker holds the private half of the key it registers (it signs the challenge).
 * - Every later connection signs a fresh 32-byte nonce under a domain-separated payload; the hub holds only public
 *   keys, so nothing in its database or logs lets anyone connect as a machine.
 * - A revoked machine has its public key deleted (the row keeps its history): its signature can no longer verify.
 * - A machine whose fingerprint (a hash of the OS machine id) matches the server's own is marked the hub host.
 * - L.20: a code AutoHUB sent for a lease on one of its agents (`vouchPairingCode`) is kept the same way but names
 *   that agent's machine row: pairing with it binds the key to THAT entry (no second machine), and only a worker
 *   reporting the agent's fingerprint may use it.
 * - Hub-linked workers (packages/sdk/src/hub/app-link/hub-workers.ts): a code the LINKED HUB asks for
 *   (`createHubPairingCode`) is bound to one AutoHUB agent (`autohub_device_id`): one live code per agent (a new mint
 *   ends the older one), at most APP_LINK_HUB_WORKER_MAX_LIVE_CODES live in all, ten minutes, one use, kept only as
 *   its SHA-256. Pairing with it binds the key to THAT agent's machine (the row already holding its id, else its
 *   `hub-<hash>` L.20 row, made if missing: one machine per agent), accepted at once, named after the agent's
 *   hostname. Its level (./hub-levels.ts): a new machine that places no sandboxes starts at what the hub allows on
 *   that agent (Sandbox when it places them, or no offer says); pairing never lowers a level, and never moves one a
 *   person set. A re-pair puts the new key on the row: the old key stops verifying at once, and the
 *   caller closes its socket (`rekeyed`). A machine that already reported a fingerprint keeps it: another device
 *   holding a leaked code cannot take it over. Why a hub pairing was refused is kept on the code row
 *   (`refused_reason`, shown as the agent's status), never the code.
 * - Accounts phase 4b: a hub code names its hub's link beside the agent (`autohub_link_id`): one live code per agent
 *   OF THAT HUB, the live-code cap per hub, and pairing binds the key to that hub's agent's machine (another hub's
 *   agent with the same id is another machine), at the level that hub allows.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
export { isPairingCode } from '../../../packages/tool-host/src/wire/worker-auth.ts';
import {
  isPairingCode,
  normalizeCode,
  PAIRING_CODE_ALPHABET,
  PAIRING_CODE_LENGTH,
  signedPayload,
  verifySignature,
  type AuthConnect,
  type AuthPair,
  type AuthRefusal,
} from '../../../packages/tool-host/src/wire/worker-auth.ts';
import {
  APP_LINK_HUB_WORKER_CODE_TTL_MS,
  APP_LINK_HUB_WORKER_MAX_LIVE_CODES,
  type AppLinkHubWorkerReason,
} from '../../../packages/sdk/src/hub/app-link/hub-workers.ts';
import { FIRST_HUB_LINK, hubMachineId } from './hub-agents.ts';
import { getMachine, logEvent, reportColumns, toMachine, type MachineRecord, type MachinesDb } from './repo.ts';
import {
  HUB_FIRST_CEILING,
  hubMaxOf,
  recordHubLevel,
  settleCeiling,
  settledCeiling,
  startingCeiling,
} from './hub-levels.ts';

export const PAIRING_CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_LIVE_CODES = 5;
/** The live hub-minted codes allowed at once (one per agent): APP_LINK_HUB_WORKER_MAX_LIVE_CODES. */
export const MAX_LIVE_HUB_CODES = APP_LINK_HUB_WORKER_MAX_LIVE_CODES;

/** A new code: uniform over the alphabet (32 = 2^5, so a byte's low five bits are uniform). */
export function newPairingCode(): string {
  const bytes = randomBytes(PAIRING_CODE_LENGTH);
  let code = '';
  for (const byte of bytes) code += PAIRING_CODE_ALPHABET[byte & 31] ?? '0';
  return code;
}

export const hashCode = (code: string): string => createHash('sha256').update(normalizeCode(code)).digest('hex');

/** The same fingerprint a worker reports (packages/cli/src/worker/report.ts): a hash, never the id itself. */
export function hostFingerprint(): string {
  let id: string;
  try {
    id = readFileSync('/etc/machine-id', 'utf8').trim();
  } catch {
    id = hostname();
  }
  return createHash('sha256').update(`tool-host-machine:${id}`).digest('hex');
}

export class PairingRefused extends Error {
  override readonly name = 'PairingRefused';
}

/** Makes a pairing code for `ownerId`; the plain code is answered once and never stored. */
export async function createPairingCode(
  db: MachinesDb,
  ownerId: string,
  now: Date,
): Promise<{ readonly code: string; readonly expiresAt: Date }> {
  const live = await db
    .selectFrom('machine_pairing_codes')
    .select((eb) => eb.fn.countAll<string>().as('n'))
    .where('owner_id', '=', ownerId)
    .where('used_at', 'is', null)
    .where('expires_at', '>', now)
    .executeTakeFirstOrThrow();
  if (Number(live.n) >= MAX_LIVE_CODES) throw new PairingRefused('too many pairing codes are waiting; use one first');
  const code = newPairingCode();
  const expiresAt = new Date(now.getTime() + PAIRING_CODE_TTL_MS);
  await db
    .insertInto('machine_pairing_codes')
    .values({
      code_hash: hashCode(code),
      owner_id: ownerId,
      created_at: now,
      expires_at: expiresAt,
      used_at: null,
      machine_id: null,
    })
    .execute();
  return { code, expiresAt };
}

/**
 * L.20: keeps a pairing code AutoHUB made for a lease on its agent `machineId` (the agent's tool-host dials this
 * app's worker gateway with it, on the LAN). Ten minutes, one use, as any code; it binds the key to that machine.
 */
export async function vouchPairingCode(
  db: MachinesDb,
  ownerId: string,
  machineId: string,
  code: string,
  now: Date,
): Promise<void> {
  if (!isPairingCode(code)) throw new PairingRefused('not a pairing code');
  await db
    .insertInto('machine_pairing_codes')
    .values({
      code_hash: hashCode(code),
      owner_id: ownerId,
      created_at: now,
      expires_at: new Date(now.getTime() + PAIRING_CODE_TTL_MS),
      used_at: null,
      machine_id: machineId,
    })
    .onConflict((conflict) => conflict.column('code_hash').doNothing())
    .execute();
}

/**
 * Makes a single-use code for the linked hub's agent `autohubDeviceId` (its `workers.pairingCode`): any older live
 * code of that agent ends now, so at most one is ever live per agent. Refused past MAX_LIVE_HUB_CODES live hub codes.
 * The plain code is answered once and never stored (nor logged: callers must not log it).
 */
export async function createHubPairingCode(
  db: MachinesDb,
  input: {
    readonly ownerId: string;
    readonly autohubDeviceId: string;
    readonly hostname: string;
    /** The link of the hub that asked (its agent). */
    readonly linkId: string;
  },
  now: Date,
): Promise<{ readonly code: string; readonly expiresAt: Date }> {
  return db.transaction().execute(async (tx) => {
    // The older code of this hub's agent ends (one live code per agent); another hub's agent's stays.
    await tx
      .updateTable('machine_pairing_codes')
      .set({ expires_at: now })
      .where('autohub_link_id', '=', input.linkId)
      .where('autohub_device_id', '=', input.autohubDeviceId)
      .where('used_at', 'is', null)
      .where('expires_at', '>', now)
      .execute();
    const live = await tx
      .selectFrom('machine_pairing_codes')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('autohub_link_id', '=', input.linkId)
      .where('autohub_device_id', 'is not', null)
      .where('used_at', 'is', null)
      .where('expires_at', '>', now)
      .executeTakeFirstOrThrow();
    if (Number(live.n) >= MAX_LIVE_HUB_CODES) throw new PairingRefused('too many hub pairing codes are waiting');
    const code = newPairingCode();
    const expiresAt = new Date(now.getTime() + Math.min(APP_LINK_HUB_WORKER_CODE_TTL_MS, PAIRING_CODE_TTL_MS));
    await tx
      .insertInto('machine_pairing_codes')
      .values({
        code_hash: hashCode(code),
        owner_id: input.ownerId,
        created_at: now,
        expires_at: expiresAt,
        used_at: null,
        machine_id: null,
        autohub_device_id: input.autohubDeviceId,
        autohub_link_id: input.linkId,
        machine_name: input.hostname.slice(0, 80),
      })
      .execute();
    return { code, expiresAt };
  });
}

/** Notes why a pairing with a hub code was refused, on that code's row (never the code itself). */
async function noteRefusal(db: MachinesDb, code: string, reason: AppLinkHubWorkerReason): Promise<void> {
  if (!isPairingCode(code)) return;
  await db
    .updateTable('machine_pairing_codes')
    .set({ refused_reason: reason })
    .where('code_hash', '=', hashCode(code))
    .where('autohub_device_id', 'is not', null)
    .execute();
}

export type AuthResult =
  | {
      readonly ok: true;
      readonly machine: MachineRecord;
      readonly paired: boolean;
      /** A hub re-pair put a NEW key on a machine that had one: the caller closes the old key's sockets. */
      readonly rekeyed?: boolean;
    }
  | { readonly ok: false; readonly reason: AuthRefusal };

/**
 * Checks a worker's answer to `nonce`; on success the machine row is created (pair) or refreshed (connect).
 * `enableOnPair` (local mode, L.8): the one person paired it on purpose, so it is on at once, at its ceiling
 * (sandbox by default); server mode leaves it off until its owner opts it in.
 */
export async function authenticate(
  db: MachinesDb,
  answer: AuthPair | AuthConnect,
  nonce: string,
  now: Date,
  hubFingerprint: string,
  enableOnPair = false,
): Promise<AuthResult> {
  return answer.type === 'auth.pair'
    ? pair(db, answer, nonce, now, hubFingerprint, enableOnPair)
    : connect(db, answer, nonce, now, hubFingerprint);
}

async function pair(
  db: MachinesDb,
  answer: AuthPair,
  nonce: string,
  now: Date,
  hub: string,
  enable: boolean,
): Promise<AuthResult> {
  if (!isPairingCode(answer.code)) return { ok: false, reason: 'bad_code' };
  const payload = signedPayload('pair', nonce, { code: answer.code, publicKey: answer.publicKey });
  if (!(await verifySignature(answer.publicKey, payload, answer.signature))) {
    await noteRefusal(db, answer.code, 'bad-signature');
    return { ok: false, reason: 'bad_signature' };
  }
  const known = await db
    .selectFrom('machines')
    .select('id')
    .where('public_key', '=', answer.publicKey)
    .executeTakeFirst();
  if (known !== undefined) {
    await noteRefusal(db, answer.code, 'key-in-use');
    return { ok: false, reason: 'bad_code' };
  }
  const fresh = `m_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  return db.transaction().execute(async (tx) => {
    const vouched = await tx
      .selectFrom('machine_pairing_codes')
      .select(['machine_id', 'autohub_device_id', 'autohub_link_id', 'machine_name'])
      .where('code_hash', '=', hashCode(answer.code))
      .where('used_at', 'is', null)
      .executeTakeFirst();
    const agentId = vouched?.autohub_device_id ?? null;
    // A hub code names its hub and agent; the agent's machine is decided here, from the code, never from the worker.
    const linkId = vouched?.autohub_link_id ?? FIRST_HUB_LINK;
    const machineId = agentId !== null ? await agentMachineId(tx, agentId, linkId) : (vouched?.machine_id ?? fresh);
    // One conditional update: a used, expired or unknown code changes no row.
    const claimed = await tx
      .updateTable('machine_pairing_codes')
      .set({ used_at: now, machine_id: machineId })
      .where('code_hash', '=', hashCode(answer.code))
      .where('used_at', 'is', null)
      .where('expires_at', '>', now)
      .returning('owner_id')
      .executeTakeFirst();
    if (claimed === undefined) return { ok: false, reason: 'bad_code' } as const;
    if (agentId !== null)
      return pairHubWorker(tx, {
        answer,
        machineId,
        agentId,
        linkId,
        name: vouched?.machine_name ?? answer.report.name,
        ownerId: claimed.owner_id,
        now,
        hub,
      });
    if (vouched?.machine_id != null) {
      // L.20: the hub vouched for this code for one of its agents: the key joins THAT entry, if it is that agent.
      const agent = await getMachine(tx, machineId);
      if (agent?.revokedAt !== null || (agent.fingerprint !== '' && agent.fingerprint !== answer.report.fingerprint))
        return { ok: false, reason: 'bad_code' } as const;
      const bound = await tx
        .updateTable('machines')
        .set({
          public_key: answer.publicKey,
          ...reportColumns(answer.report),
          name: agent.name,
          is_hub_host: answer.report.fingerprint === hub,
          connected_at: now,
          last_seen_at: now,
          // A built-in worker's row stays one (its lease road shares its tool host); any other is the L.20 road's.
          paired_via: agent.pairedVia === 'hub' ? 'hub' : 'lease',
        })
        .where('id', '=', machineId)
        .returningAll()
        .executeTakeFirstOrThrow();
      await logEvent(tx, machineId, claimed.owner_id, 'machine.paired', { name: agent.name, via: 'autohub' });
      return { ok: true, machine: toMachine(bound), paired: true } as const;
    }
    const row = await tx
      .insertInto('machines')
      .values({
        id: machineId,
        owner_id: claimed.owner_id,
        public_key: answer.publicKey,
        ...reportColumns(answer.report),
        is_hub_host: answer.report.fingerprint === hub,
        worker_enabled: enable,
        paired_at: now,
        connected_at: now,
        last_seen_at: now,
        revoked_at: null,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    await logEvent(tx, machineId, claimed.owner_id, 'machine.paired', { name: answer.report.name });
    return { ok: true, machine: toMachine(row), paired: true } as const;
  });
}

/**
 * The machine the built-in worker of the hub `linkId`'s agent `agentId` is: the row holding that hub's agent id, else
 * its L.20 row (`hub-<hash>`, the link hashed in but for the first's). Never another hub's agent's machine.
 */
async function agentMachineId(db: MachinesDb, agentId: string, linkId: string): Promise<string> {
  const held = await db
    .selectFrom('machines')
    .select('id')
    .where('autohub_link_id', '=', linkId)
    .where('autohub_device_id', '=', agentId)
    .executeTakeFirst();
  if (held !== undefined) return held.id;
  const offered = await db
    .selectFrom('machine_hub_agents')
    .select('machine_id')
    .where('link_id', '=', linkId)
    .where('agent_id', '=', agentId)
    .executeTakeFirst();
  return offered?.machine_id ?? hubMachineId(agentId, linkId);
}

/**
 * A worker pairing with a hub code (its claim already made): the key goes on the agent's ONE machine, made when it
 * has none, accepted at once, named after the hostname the hub gave. A new machine starts at ./hub-levels.ts
 * `startingCeiling` (what the hub allows on the agent when the worker places no sandboxes, else Sandbox); an existing
 * one keeps its level, or rises to that when nobody set it (never lower: a person's Full survives a re-pair). A
 * machine that already knows its device (a fingerprint from an earlier report) refuses a worker reporting another.
 */
async function pairHubWorker(
  tx: MachinesDb,
  input: {
    readonly answer: AuthPair;
    readonly machineId: string;
    readonly agentId: string;
    readonly linkId: string;
    readonly name: string;
    readonly ownerId: string;
    readonly now: Date;
    readonly hub: string;
  },
): Promise<AuthResult> {
  const { answer, machineId, agentId, linkId, now } = input;
  const existing = await getMachine(tx, machineId);
  if (existing !== null && existing.fingerprint !== '' && existing.fingerprint !== answer.report.fingerprint) {
    await tx
      .updateTable('machine_pairing_codes')
      .set({ refused_reason: 'bad-signature' })
      .where('code_hash', '=', hashCode(answer.code))
      .execute();
    return { ok: false, reason: 'bad_code' };
  }
  const columns = {
    public_key: answer.publicKey,
    ...reportColumns(answer.report),
    name: input.name,
    is_hub_host: answer.report.fingerprint === input.hub,
    // Accepted at once; a person who switched a built-in worker off in the app keeps it off through a re-pair.
    worker_enabled: existing?.pairedVia === 'hub' ? existing.workerEnabled : true,
    connected_at: now,
    last_seen_at: now,
    revoked_at: null,
    paired_via: 'hub',
    autohub_device_id: agentId,
    autohub_link_id: linkId,
  };
  const sandboxes = answer.report.sandboxes;
  const hubMax = await hubMaxOf(tx, agentId, linkId);
  let row;
  if (existing === null) {
    const ceiling = startingCeiling(sandboxes, hubMax);
    row = await tx
      .insertInto('machines')
      .values({ id: machineId, owner_id: input.ownerId, ...columns, ceiling, paired_at: now })
      .returningAll()
      .executeTakeFirstOrThrow();
    if (ceiling !== HUB_FIRST_CEILING) await recordHubLevel(tx, machineId, null, ceiling);
  } else {
    // A person's level stays (restored if a pairing before ./hub-levels.ts lowered it); one the hub chose follows it.
    const settled = await settledCeiling(tx, existing, sandboxes, hubMax);
    row = await tx
      .updateTable('machines')
      .set({ ...columns, ...(settled === undefined ? {} : { ceiling: settled }) })
      .where('id', '=', machineId)
      .returningAll()
      .executeTakeFirstOrThrow();
    if (settled !== undefined) await recordHubLevel(tx, machineId, existing.ceiling, settled);
  }
  const rekeyed = existing?.publicKey != null;
  await logEvent(tx, machineId, input.ownerId, 'machine.paired', { name: input.name, via: 'hub', rekeyed });
  return { ok: true, machine: toMachine(row), paired: true, rekeyed };
}

async function connect(
  db: MachinesDb,
  answer: AuthConnect,
  nonce: string,
  now: Date,
  hub: string,
): Promise<AuthResult> {
  const machine = await getMachine(db, answer.machineId);
  if (machine === null) return { ok: false, reason: 'unknown_machine' };
  if (machine.revokedAt !== null || machine.publicKey === null) return { ok: false, reason: 'revoked' };
  const payload = signedPayload('connect', nonce, { machineId: machine.id });
  if (!(await verifySignature(machine.publicKey, payload, answer.signature)))
    return { ok: false, reason: 'bad_signature' };
  const row = await db
    .updateTable('machines')
    .set({
      ...reportColumns(answer.report),
      // A built-in worker keeps the name it paired with (its agent's hostname, from the hub).
      ...(machine.pairedVia === 'hub' ? { name: machine.name } : {}),
      is_hub_host: answer.report.fingerprint === hub,
      connected_at: now,
      last_seen_at: now,
    })
    .where('id', '=', machine.id)
    .where('public_key', '=', machine.publicKey)
    .returningAll()
    .executeTakeFirst();
  if (row === undefined) return { ok: false, reason: 'revoked' };
  // A built-in worker's report decides its level as at pairing: one that now places sandboxes (A5.36) goes back to
  // Sandbox off a level the hub chose; a person's level stays (./hub-levels.ts).
  if (machine.pairedVia === 'hub' && machine.autohubDeviceId !== null) {
    const settled = await settleCeiling(
      db,
      toMachine(row),
      answer.report.sandboxes,
      await hubMaxOf(db, machine.autohubDeviceId, machine.autohubLinkId ?? FIRST_HUB_LINK),
    );
    if (settled !== undefined) return { ok: true, machine: { ...toMachine(row), ceiling: settled }, paired: false };
  }
  return { ok: true, machine: toMachine(row), paired: false };
}
