/**
 * SSH machines (docs/architecture/ssh-machines.md): machines the app reaches over plain SSH, with nothing of ours on
 * them. Each is a `machines` row plus its `machine_ssh` sidecar (../migrations/0007), on the same ceiling, leases,
 * audit, kill switch and revoke as a paired worker (../service.ts decides those; this file owns what is SSH's own).
 *
 *  - Adding one: the person confirms a scanned (or pasted) host key, which is pinned; the machine is probed with the
 *    credential (whoami, uname, git, SFTP, the folder) and saved only when the probe passes.
 *  - The credential: a private key generated here (its public line shown once and kept for copying), a pasted one
 *    (with its passphrase), or a project secret by name (opened at each connect, never stored). Sealed under the app
 *    key purpose `ssh-machines`, the machine id as the AAD; never answered, never logged; revoke wipes it.
 *  - One pooled connection per machine while anything uses it, closed after a minute idle; a dropped one is made
 *    again on the next call, its orphaned process groups killed first.
 *  - A changed host key is refused before any credential is sent, and the machine shows `host_key_changed` with the
 *    fingerprint it presented until a person re-pins it.
 *  - Replace key (its owner's, each step explicit and in the machine's events): a new credential is tested against the
 *    saved machine; its public line can be appended to the account's ~/.ssh/authorized_keys over the CURRENT
 *    credential's connection; the switch tests it again and keeps the old one when that fails; the replaced key's
 *    public line is kept until its owner removes it from authorized_keys (over the NEW key's connection) or keeps it.
 */
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import {
  fingerprintOf,
  parseHostKey,
  shellQuote,
  validHost,
  validPort,
  validUser,
  type PinnedHostKey,
} from '../../../../packages/tool-host/src/ssh/host-key.ts';
import type { GateOptions, PermissionGate } from '../../../../packages/tool-host/src/policy/gate.ts';
import { logEvent, type MachinesDb } from '../repo.ts';
import { SshConnectFailure, SshConnection, type SshAuth, type SshEndpoint } from './connection.ts';
import { createSshToolHost, type SshToolHost } from './host.ts';
import { RemoteGroups } from './processes.ts';
import { probe, probeOn, scanHostKeys, type ProbeProblem, type ProbeResult } from './scan.ts';

// ssh2 is CommonJS: Node's ESM loader finds only some of its names (`Client`), not `utils`, so it is required.
const sshUtils = (createRequire(import.meta.url)('ssh2') as typeof import('ssh2')).utils;

/** A credential that signs in to nothing (a machine whose credential was removed, about to be given a new one). */
const NO_AUTH: SshAuth = { privateKey: '' };

/** How long a generated key waits to be used by an add (it is only in memory until then). */
const PENDING_KEY_MS = 30 * 60_000;
const IDLE_CLOSE_MS = 60_000;
/** A probe younger than this keeps a machine "reachable" while nothing is connected. */
export const PROBE_FRESH_MS = 5 * 60_000;
/** A failed probe older than this is redone before a list reports the machine not connected (it may have been a blip). */
export const FAILED_PROBE_FRESH_MS = 20_000;
/** How long an agent's list waits for a stale machine's new probe before answering its last one. */
export const FRESHEN_WAIT_MS = 4_000;

export type SshAuthKind = 'generated' | 'key' | 'secret';

/** The credential an add or a change names. */
export type SshCredentialInput =
  | { readonly kind: 'generated'; readonly keyId: string }
  | { readonly kind: 'key'; readonly privateKey: string; readonly passphrase?: string }
  | { readonly kind: 'secret'; readonly projectId: string; readonly name: string; readonly passphrase?: string };

/** What is sealed in `credential_sealed`. */
type StoredCredential =
  | { readonly kind: 'key'; readonly privateKey: string; readonly passphrase?: string }
  | { readonly kind: 'secret'; readonly projectId: string; readonly name: string; readonly passphrase?: string };

export interface SshMachineRecord {
  readonly machineId: string;
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly authKind: SshAuthKind;
  readonly publicKey: string | null;
  readonly secret: { readonly projectId: string; readonly name: string } | null;
  readonly hostKey: PinnedHostKey;
  readonly folder: string;
  readonly lastProbeAt: Date | null;
  readonly lastProbeOk: boolean | null;
  readonly lastProblem: ProbeProblem | null;
  readonly presented: string | null;
  readonly hasCredential: boolean;
  /** The key replaced last (its public line), while its line may still be in authorized_keys. */
  readonly replacedKey: SshPublicKey | null;
}

/** A sign-in key's public half: `type blob` (no comment), its blob and SHA-256 fingerprint. */
export interface SshPublicKey {
  readonly line: string;
  readonly blob: string;
  readonly fingerprint: string;
}

/** The public half of a private key (or of a public line), or null when it cannot be read. */
export function publicKeyOf(auth: SshAuth): SshPublicKey | null {
  if (auth.privateKey === '') return null;
  try {
    // A file holding several keys answers a list (its first is the one ssh2 signs in with).
    const parsed: unknown = sshUtils.parseKey(
      auth.privateKey,
      auth.passphrase === undefined || auth.passphrase === '' ? undefined : auth.passphrase,
    );
    const key: unknown = Array.isArray(parsed) ? (parsed as unknown[])[0] : parsed;
    if (typeof key !== 'object' || key === null || key instanceof Error || !('getPublicSSH' in key)) return null;
    const typed = key as { readonly type: string; getPublicSSH(): Buffer };
    return publicLine(`${typed.type} ${typed.getPublicSSH().toString('base64')}`);
  } catch {
    return null;
  }
}

/** A stored public line read back (`type blob`). */
function publicLine(line: string | null): SshPublicKey | null {
  const [type, blob] = (line ?? '').trim().split(/\s+/);
  if (type === undefined || blob === undefined || !/^[A-Za-z0-9+/]+=*$/.test(blob)) return null;
  return { line: `${type} ${blob}`, blob, fingerprint: fingerprintOf(Buffer.from(blob, 'base64')) };
}

/**
 * Appends a public line to the account's ~/.ssh/authorized_keys (made, 700/600, when missing) unless a line with that
 * key is there already; answers `added` or `present`. The blob is matched as a whole field, so a line with options in
 * front of the key, or a comment after it, counts.
 */
export const INSTALL_KEY = (key: SshPublicKey): string =>
  [
    'set -e',
    'umask 077',
    'd="$HOME/.ssh"',
    'f="$d/authorized_keys"',
    'mkdir -p "$d"',
    '[ -e "$f" ] || : > "$f"',
    `if awk -v b=${shellQuote(key.blob)} '{ for (i = 1; i <= NF; i++) if ($i == b) found = 1 } END { exit found ? 0 : 1 }' "$f"; then echo present; exit 0; fi`,
    'if [ -s "$f" ] && [ -n "$(tail -c 1 "$f")" ]; then printf "\\n" >> "$f"; fi',
    `printf '%s\\n' ${shellQuote(`${key.line} cuck-ssh-machine`)} >> "$f"`,
    'echo added',
  ].join('\n');

/**
 * Removes every line of the account's ~/.ssh/authorized_keys that holds `key` (a whole field), through a temp file
 * in the same folder renamed over it (never a half-written file); answers `removed <n>`.
 */
export const REMOVE_KEY = (key: SshPublicKey): string =>
  [
    'set -e',
    'f="$HOME/.ssh/authorized_keys"',
    'if [ ! -f "$f" ]; then echo "removed 0"; exit 0; fi',
    `n=$(awk -v b=${shellQuote(key.blob)} '{ for (i = 1; i <= NF; i++) if ($i == b) { c++; break } } END { print c + 0 }' "$f")`,
    'if [ "$n" -gt 0 ]; then',
    '  t=$(mktemp "$f.XXXXXX")',
    `  awk -v b=${shellQuote(key.blob)} '{ d = 0; for (i = 1; i <= NF; i++) if ($i == b) d = 1 } !d' "$f" > "$t"`,
    '  chmod 600 "$t"',
    '  mv -f "$t" "$f"',
    'fi',
    'echo "removed $n"',
  ].join('\n');

/** Whether a machine can be reached now, as an agent is told it (`SshMachines.reachability`). */
export interface SshReachability {
  readonly online: boolean;
  /** Why it is not (null when it is). */
  readonly reason: string | null;
}

export class SshMachineRefusal extends Error {
  override readonly name = 'SshMachineRefusal';
  readonly code: 'validation' | 'not_found' | 'unreachable' | 'credential' | 'host_key';
  readonly problem: ProbeProblem | null;
  constructor(code: SshMachineRefusal['code'], message: string, problem: ProbeProblem | null = null) {
    super(message);
    this.code = code;
    this.problem = problem;
  }
}

/** Opens one project secret's value, at the moment of a connect (null: there is none the person may use). */
export interface ProjectSecretPort {
  open(projectId: string, name: string): Promise<string | null>;
  names(projectId: string): Promise<readonly string[]>;
}

export interface SshDraft {
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly credential: SshCredentialInput;
  /** The host key line the person confirmed (`ssh-ed25519 AAAA…`). */
  readonly hostKey: string;
  readonly folder: string;
}

export interface SshMachinesOptions {
  readonly db: MachinesDb;
  readonly now: () => Date;
  readonly seal: (machineId: string, plaintext: string) => string;
  readonly open: (machineId: string, sealed: string) => string;
  readonly secrets?: ProjectSecretPort;
}

const PROBLEMS: readonly ProbeProblem[] = [
  'host_key_changed',
  'auth_failed',
  'credential_refused',
  'unreachable',
  'timeout',
  'no_sftp',
  'not_posix',
  'no_folder',
];

/** What a failed probe means, in words a person can act on (the panel shows the code's own copy). */
export const PROBE_MESSAGE: Readonly<Record<ProbeProblem, string>> = {
  host_key_changed: 'The machine presented a different host key than the one pinned: it was not trusted.',
  auth_failed: 'The machine refused the key: put its public half in the account’s authorized_keys.',
  credential_refused: 'The private key could not be read: check it is an OpenSSH key and its passphrase.',
  unreachable: 'The machine could not be reached at that host and port.',
  timeout: 'The machine did not answer in time.',
  no_sftp: 'The machine does not offer SFTP, which the agent’s file tools need.',
  not_posix: 'The machine has no POSIX shell (a Windows machine is not supported).',
  no_folder: 'The folder is not there on the machine (or the account cannot open it).',
};

/**
 * A failed probe as the refusal an add or a change answers: its problem kept (the API answers it as `ssh_<problem>`,
 * ./panel.ts), and a missing folder named.
 */
function probeRefusal(problem: ProbeProblem, folder: string): SshMachineRefusal {
  return new SshMachineRefusal(
    problem === 'host_key_changed' ? 'host_key' : 'unreachable',
    problem === 'no_folder'
      ? `The folder ${folder} is not there on the machine (or the account cannot open it).`
      : PROBE_MESSAGE[problem],
    problem,
  );
}

const toRecord = (row: {
  machine_id: string;
  host: string;
  port: number;
  username: string;
  auth_kind: string;
  credential_sealed: string | null;
  public_key: string | null;
  host_key_type: string;
  host_key_blob: string;
  host_key_fingerprint: string;
  folder: string;
  last_probe_at: Date | null;
  last_probe_ok: boolean | null;
  last_problem: string | null;
  presented_fingerprint: string | null;
  replaced_public_key?: string | null;
}): SshMachineRecord => ({
  machineId: row.machine_id,
  host: row.host,
  port: row.port,
  username: row.username,
  authKind: row.auth_kind === 'secret' ? 'secret' : row.auth_kind === 'generated' ? 'generated' : 'key',
  publicKey: row.public_key,
  secret: null,
  hostKey: { type: row.host_key_type, blob: row.host_key_blob, fingerprint: row.host_key_fingerprint },
  folder: row.folder,
  lastProbeAt: row.last_probe_at,
  lastProbeOk: row.last_probe_ok,
  lastProblem: (PROBLEMS as readonly string[]).includes(row.last_problem ?? '')
    ? (row.last_problem as ProbeProblem)
    : null,
  presented: row.presented_fingerprint,
  hasCredential: row.credential_sealed !== null,
  replacedKey: publicLine(row.replaced_public_key ?? null),
});

/** A folder on the machine: absolute, normalized, no `..`. */
export function validFolder(folder: string): boolean {
  if (!folder.startsWith('/') || folder.length > 1000 || folder.includes('\0') || folder.includes('\n')) return false;
  return !folder.split('/').some((part) => part === '..' || part === '.');
}

/** `folder` as a folder inside the machine's (itself, or below it), or null when it is not. */
export function folderInside(machineFolder: string, folder: string): string | null {
  if (!validFolder(folder)) return null;
  const base = machineFolder.replace(/\/+$/, '') || '/';
  const wanted = folder.replace(/\/+$/, '') || '/';
  if (wanted === base) return wanted;
  return wanted.startsWith(base === '/' ? '/' : `${base}/`) ? wanted : null;
}

interface Pooled {
  connection: Promise<SshConnection>;
  users: number;
  idle: ReturnType<typeof setTimeout> | undefined;
}

export class SshMachines {
  readonly #db: MachinesDb;
  readonly #now: () => Date;
  readonly #options: SshMachinesOptions;
  readonly #pending = new Map<
    string,
    { readonly privateKey: string; readonly publicKey: string; readonly at: number }
  >();
  readonly #pool = new Map<string, Pooled>();
  readonly #groups = new Map<string, RemoteGroups>();
  /** Machines whose stale probe is being redone, each with its run (a refusal's message, or null). */
  readonly #refreshing = new Map<string, Promise<string | null>>();
  #secrets: ProjectSecretPort | undefined;

  constructor(options: SshMachinesOptions) {
    this.#db = options.db;
    this.#now = options.now;
    this.#options = options;
    this.#secrets = options.secrets;
  }

  /** Project secrets (the credential kind `secret`), wired by the module once its services are ready. */
  useSecrets(port: ProjectSecretPort | undefined): void {
    this.#secrets = port;
  }

  /** A new ed25519 key pair, held here (memory only) until an add uses it; only its public line is answered. */
  generateKey(): { readonly keyId: string; readonly publicKey: string } {
    const now = this.#now().getTime();
    for (const [id, pending] of this.#pending) if (now - pending.at > PENDING_KEY_MS) this.#pending.delete(id);
    const pair = sshUtils.generateKeyPairSync('ed25519', { comment: 'cuck-ssh-machine' });
    const keyId = randomUUID();
    this.#pending.set(keyId, { privateKey: pair.private, publicKey: pair.public.trim(), at: now });
    return { keyId, publicKey: pair.public.trim() };
  }

  /** The machine's host keys, for a person to confirm one (nothing is trusted on first use). */
  async scan(host: string, port: number): Promise<readonly PinnedHostKey[]> {
    if (!validHost(host) || !validPort(port)) throw new SshMachineRefusal('validation', 'Not a host and port.');
    return scanHostKeys(host, port);
  }

  async record(machineId: string): Promise<SshMachineRecord | null> {
    const row = await this.#db
      .selectFrom('machine_ssh')
      .selectAll()
      .where('machine_id', '=', machineId)
      .executeTakeFirst();
    if (row === undefined) return null;
    const record = toRecord(row);
    if (record.authKind !== 'secret' || row.credential_sealed === null) return record;
    try {
      const stored = JSON.parse(this.#options.open(machineId, row.credential_sealed)) as StoredCredential;
      return stored.kind === 'secret'
        ? { ...record, secret: { projectId: stored.projectId, name: stored.name } }
        : record;
    } catch {
      return record;
    }
  }

  async isSsh(machineId: string): Promise<boolean> {
    return (await this.record(machineId)) !== null;
  }

  /** Checks a draft's fields and turns its credential into the key to sign in with. */
  async #resolveDraft(draft: SshDraft): Promise<{
    readonly endpoint: SshEndpoint;
    readonly stored: StoredCredential;
    readonly publicKey: string | null;
    readonly authKind: SshAuthKind;
  }> {
    if (!validHost(draft.host)) throw new SshMachineRefusal('validation', 'The host is not a host name or address.');
    if (!validPort(draft.port)) throw new SshMachineRefusal('validation', 'The port is not 1–65535.');
    if (!validUser(draft.username)) throw new SshMachineRefusal('validation', 'The user is not a user name.');
    if (!validFolder(draft.folder))
      throw new SshMachineRefusal('validation', 'The folder is an absolute path on the machine (no . or ..).');
    const hostKey = parseHostKey(draft.hostKey);
    if (hostKey === null) throw new SshMachineRefusal('validation', 'The host key is not one we can pin.');
    const credential = draft.credential;
    let stored: StoredCredential;
    let publicKey: string | null = null;
    let auth: SshAuth;
    if (credential.kind === 'generated') {
      const pending = this.#pending.get(credential.keyId);
      if (pending === undefined)
        throw new SshMachineRefusal('credential', 'That generated key has expired: generate another.');
      stored = { kind: 'key', privateKey: pending.privateKey };
      publicKey = pending.publicKey;
      auth = { privateKey: pending.privateKey };
    } else if (credential.kind === 'key') {
      const privateKey = credential.privateKey.trim();
      if (privateKey === '' || privateKey.length > 16_384)
        throw new SshMachineRefusal('validation', 'The private key is empty or too long.');
      const passphrase = credential.passphrase ?? '';
      stored = { kind: 'key', privateKey, ...(passphrase === '' ? {} : { passphrase }) };
      auth = { privateKey, ...(passphrase === '' ? {} : { passphrase }) };
    } else {
      const secrets = this.#secrets;
      if (secrets === undefined) throw new SshMachineRefusal('credential', 'Project secrets are not available here.');
      if (!(await secrets.names(credential.projectId)).includes(credential.name))
        throw new SshMachineRefusal('credential', `That project gives you no secret named ${credential.name}.`);
      const value = await secrets.open(credential.projectId, credential.name);
      if (value === null) throw new SshMachineRefusal('credential', `You may not use the secret ${credential.name}.`);
      const passphrase = credential.passphrase ?? '';
      stored = {
        kind: 'secret',
        projectId: credential.projectId,
        name: credential.name,
        ...(passphrase === '' ? {} : { passphrase }),
      };
      auth = { privateKey: value, ...(passphrase === '' ? {} : { passphrase }) };
    }
    return {
      endpoint: { host: draft.host, port: draft.port, username: draft.username, hostKey, auth },
      stored,
      publicKey,
      authKind: credential.kind,
    };
  }

  /** Tries a draft (before saving): signs in and probes; nothing is stored. */
  async test(draft: SshDraft): Promise<ProbeResult> {
    const resolved = await this.#resolveDraft(draft);
    return probe(resolved.endpoint, draft.folder);
  }

  /**
   * Adds an SSH machine: the draft is probed and saved only when the probe passes (its row and sidecar, the
   * credential sealed). Answers the new machine's id.
   */
  async create(
    input: SshDraft & { readonly name: string; readonly ownerId: string; readonly ceiling: 'direct' | 'full' },
  ): Promise<string> {
    const name = input.name.trim();
    if (name === '' || name.length > 80) throw new SshMachineRefusal('validation', 'The name is 1–80 characters.');
    const resolved = await this.#resolveDraft(input);
    const result = await probe(resolved.endpoint, input.folder);
    if (!result.ok) throw probeRefusal(result.problem ?? 'unreachable', input.folder);
    const machineId = `ssh-${randomUUID()}`;
    const now = this.#now();
    await this.#db.transaction().execute(async (tx) => {
      await tx
        .insertInto('machines')
        .values({
          id: machineId,
          owner_id: input.ownerId,
          name,
          public_key: null,
          os: result.platform ?? 'linux',
          arch: result.arch ?? '',
          tool_host_version: 'ssh',
          protocol: '1.2',
          tools: JSON.stringify([]),
          sandboxes: false,
          gpu: false,
          enforcement: null,
          fingerprint: `ssh:${resolved.endpoint.hostKey.fingerprint}`,
          is_hub_host: false,
          worker_enabled: true,
          ceiling: input.ceiling,
          paired_at: now,
          connected_at: null,
          last_seen_at: now,
          revoked_at: null,
        })
        .execute();
      await tx
        .insertInto('machine_ssh')
        .values({
          machine_id: machineId,
          host: input.host,
          port: input.port,
          username: input.username,
          auth_kind: resolved.authKind,
          credential_sealed: this.#options.seal(machineId, JSON.stringify(resolved.stored)),
          public_key: resolved.publicKey,
          host_key_type: resolved.endpoint.hostKey.type,
          host_key_blob: resolved.endpoint.hostKey.blob,
          host_key_fingerprint: resolved.endpoint.hostKey.fingerprint,
          folder: result.folder ?? input.folder,
          last_probe_at: now,
          last_probe_ok: true,
          last_problem: null,
          presented_fingerprint: null,
          created_at: now,
          replaced_public_key: null,
        })
        .execute();
    });
    if (input.credential.kind === 'generated') this.#pending.delete(input.credential.keyId);
    await logEvent(this.#db, machineId, input.ownerId, 'machine.ssh.added', {
      host: input.host,
      port: input.port,
      username: input.username,
      auth: resolved.authKind,
      hostKey: resolved.endpoint.hostKey.fingerprint,
    });
    return machineId;
  }

  /** The endpoint of a saved machine, its credential opened now (for this connect only). */
  async #endpointOf(machineId: string): Promise<{ readonly endpoint: SshEndpoint; readonly record: SshMachineRecord }> {
    const row = await this.#db
      .selectFrom('machine_ssh')
      .selectAll()
      .where('machine_id', '=', machineId)
      .executeTakeFirst();
    if (row === undefined) throw new SshMachineRefusal('not_found', 'No such SSH machine.');
    if (row.credential_sealed === null)
      throw new SshMachineRefusal('credential', 'The machine’s credential was removed.');
    let stored: StoredCredential;
    try {
      stored = JSON.parse(this.#options.open(machineId, row.credential_sealed)) as StoredCredential;
    } catch {
      throw new SshMachineRefusal('credential', 'The machine’s credential could not be opened: enter it again.');
    }
    let privateKey = stored.kind === 'key' ? stored.privateKey : null;
    if (stored.kind === 'secret') {
      privateKey = (await this.#secrets?.open(stored.projectId, stored.name)) ?? null;
      if (privateKey === null)
        throw new SshMachineRefusal('credential', `The secret ${stored.name} cannot be used now.`);
    }
    const record = toRecord(row);
    return {
      record,
      endpoint: {
        host: row.host,
        port: row.port,
        username: row.username,
        hostKey: record.hostKey,
        auth: {
          privateKey: privateKey ?? '',
          ...(stored.passphrase === undefined ? {} : { passphrase: stored.passphrase }),
        },
      },
    };
  }

  async #recordProbe(machineId: string, result: Pick<ProbeResult, 'ok' | 'problem' | 'presented'>): Promise<void> {
    const now = this.#now();
    await this.#db
      .updateTable('machine_ssh')
      .set({
        last_probe_at: now,
        last_probe_ok: result.ok,
        last_problem: result.problem,
        presented_fingerprint: result.problem === 'host_key_changed' ? result.presented : null,
      })
      .where('machine_id', '=', machineId)
      .execute();
    if (result.ok)
      await this.#db.updateTable('machines').set({ last_seen_at: now }).where('id', '=', machineId).execute();
    // A key that changed: a connection made before (to the old key) is not used again either.
    if (result.problem === 'host_key_changed') this.#drop(machineId);
  }

  /** Probes a saved machine again (Test), recording what it found. */
  async retest(machineId: string): Promise<ProbeResult> {
    const { endpoint, record } = await this.#endpointOf(machineId);
    const result = await probe(endpoint, record.folder);
    await this.#recordProbe(machineId, result);
    return result;
  }

  /**
   * Changes a saved machine: its folder, its credential, or its pinned host key (a key the person confirmed after a
   * change). A new folder, credential or key is probed first and saved only when it passes. `createFolder`: the
   * folder is made first, as the machine's account (`mkdir -p` on the probe's connection), when the person asked for it
   * (a rebuilt machine has lost it).
   */
  async update(
    machineId: string,
    actorId: string,
    patch: {
      readonly folder?: string;
      readonly credential?: SshCredentialInput;
      readonly hostKey?: string;
      readonly createFolder?: boolean;
    },
  ): Promise<void> {
    const { endpoint, record } = await this.#endpointOf(machineId).catch(async (error: unknown) => {
      // A removed credential can still be replaced.
      if (error instanceof SshMachineRefusal && error.code === 'credential' && patch.credential !== undefined) {
        const found = await this.record(machineId);
        if (found === null) throw error;
        return {
          record: found,
          endpoint: {
            host: found.host,
            port: found.port,
            username: found.username,
            hostKey: found.hostKey,
            auth: NO_AUTH,
          },
        };
      }
      throw error;
    });
    const draft: SshDraft = {
      host: endpoint.host,
      port: endpoint.port,
      username: endpoint.username,
      folder: patch.folder ?? record.folder,
      hostKey: patch.hostKey ?? `${record.hostKey.type} ${record.hostKey.blob}`,
      credential:
        patch.credential ??
        ({
          kind: 'key',
          privateKey: endpoint.auth.privateKey,
          ...(endpoint.auth.passphrase === undefined ? {} : { passphrase: endpoint.auth.passphrase }),
        } as const),
    };
    const resolved = await this.#resolveDraft(draft);
    const createFolder = patch.createFolder === true;
    const result = await probe(resolved.endpoint, draft.folder, { createFolder });
    if (!result.ok) throw probeRefusal(result.problem ?? 'unreachable', draft.folder);
    const credentialChanged = patch.credential !== undefined;
    // The key it signed in with until now, kept (public line only) while its line may still be in authorized_keys.
    const before = credentialChanged ? publicKeyOf(endpoint.auth) : null;
    const after = credentialChanged ? publicKeyOf(resolved.endpoint.auth) : null;
    let replaced = record.replacedKey;
    if (before !== null && before.blob !== after?.blob) replaced = before;
    if (replaced !== null && replaced.blob === after?.blob) replaced = null;
    await this.#db
      .updateTable('machine_ssh')
      .set({
        folder: result.folder ?? draft.folder,
        host_key_type: resolved.endpoint.hostKey.type,
        host_key_blob: resolved.endpoint.hostKey.blob,
        host_key_fingerprint: resolved.endpoint.hostKey.fingerprint,
        ...(credentialChanged
          ? {
              auth_kind: resolved.authKind,
              credential_sealed: this.#options.seal(machineId, JSON.stringify(resolved.stored)),
              public_key: resolved.publicKey,
              replaced_public_key: replaced?.line ?? null,
            }
          : {}),
        last_probe_at: this.#now(),
        last_probe_ok: true,
        last_problem: null,
        presented_fingerprint: null,
      })
      .where('machine_id', '=', machineId)
      .execute();
    await this.#db
      .updateTable('machines')
      .set({ fingerprint: `ssh:${resolved.endpoint.hostKey.fingerprint}`, last_seen_at: this.#now() })
      .where('id', '=', machineId)
      .execute();
    if (patch.credential?.kind === 'generated') this.#pending.delete(patch.credential.keyId);
    if (patch.hostKey !== undefined && resolved.endpoint.hostKey.fingerprint !== record.hostKey.fingerprint)
      await logEvent(this.#db, machineId, actorId, 'machine.ssh.repinned', {
        from: record.hostKey.fingerprint,
        to: resolved.endpoint.hostKey.fingerprint,
      });
    if (patch.folder !== undefined || createFolder)
      await logEvent(this.#db, machineId, actorId, 'machine.ssh.folder', {
        folder: draft.folder,
        ...(createFolder ? { createdIfMissing: true } : {}),
      });
    if (credentialChanged)
      await logEvent(this.#db, machineId, actorId, 'machine.ssh.credential', {
        auth: resolved.authKind,
        from: before?.fingerprint ?? null,
        to: after?.fingerprint ?? null,
      });
    // The pooled connection was made with the old settings: the next use connects again.
    this.#drop(machineId);
  }

  /** A saved machine's draft with another credential (its host, user, pinned key and folder). */
  async #draftWith(machineId: string, credential: SshCredentialInput): Promise<SshDraft> {
    const record = await this.record(machineId);
    if (record === null) throw new SshMachineRefusal('not_found', 'No such SSH machine.');
    return {
      host: record.host,
      port: record.port,
      username: record.username,
      folder: record.folder,
      hostKey: `${record.hostKey.type} ${record.hostKey.blob}`,
      credential,
    };
  }

  /**
   * Replace key, the test: signs in to the saved machine with `credential` and probes it. Nothing is stored or
   * changed (the machine keeps signing in with its own credential); a generated key stays held for the switch.
   */
  async testCredential(machineId: string, actorId: string, credential: SshCredentialInput): Promise<ProbeResult> {
    const draft = await this.#draftWith(machineId, credential);
    const resolved = await this.#resolveDraft(draft);
    const result = await probe(resolved.endpoint, draft.folder);
    await logEvent(this.#db, machineId, actorId, 'machine.ssh.key.tested', {
      auth: credential.kind,
      key: publicKeyOf(resolved.endpoint.auth)?.fingerprint ?? null,
      ok: result.ok,
      problem: result.problem,
    });
    return result;
  }

  /** A fresh connection with the machine's saved credential (refused, with its problem, when it cannot be made). */
  async #connectSaved(machineId: string): Promise<{ readonly connection: SshConnection; readonly auth: SshAuth }> {
    const { endpoint, record } = await this.#endpointOf(machineId);
    try {
      return { connection: await SshConnection.connect(endpoint), auth: endpoint.auth };
    } catch (error) {
      if (error instanceof SshConnectFailure) {
        await this.#recordProbe(machineId, { ok: false, problem: error.problem, presented: error.presented });
        throw probeRefusal(error.problem, record.folder);
      }
      throw error;
    }
  }

  /** Runs a fixed script on the connection; refused with what it said when it fails. */
  static async #script(connection: SshConnection, script: string, what: string): Promise<string> {
    const answer = await connection.run(`/bin/sh -c ${shellQuote(script)}`).catch(() => null);
    if (answer?.code !== 0) {
      const said = (answer?.stderr ?? '').trim().split('\n')[0]?.slice(0, 200) ?? '';
      throw new SshMachineRefusal('unreachable', `${what}${said === '' ? '' : `: ${said}`}`);
    }
    return answer.stdout.trim();
  }

  /**
   * Replace key, the optional install: appends `credential`'s public line to the account's ~/.ssh/authorized_keys
   * over a connection made with the machine's CURRENT credential (which is not changed). Answers the line and whether
   * it was added (false: a line with that key was there already).
   */
  async installKey(
    machineId: string,
    actorId: string,
    credential: SshCredentialInput,
  ): Promise<{ readonly key: SshPublicKey; readonly added: boolean }> {
    const resolved = await this.#resolveDraft(await this.#draftWith(machineId, credential));
    const key = publicKeyOf(resolved.endpoint.auth);
    if (key === null) throw new SshMachineRefusal('credential', PROBE_MESSAGE.credential_refused, 'credential_refused');
    const { connection } = await this.#connectSaved(machineId);
    let said: string;
    try {
      said = await SshMachines.#script(connection, INSTALL_KEY(key), 'The key could not be added to authorized_keys');
    } finally {
      connection.close();
    }
    const added = said.endsWith('added');
    await logEvent(this.#db, machineId, actorId, 'machine.ssh.key.installed', {
      key: key.fingerprint,
      added,
      file: '~/.ssh/authorized_keys',
    });
    return { key, added };
  }

  /**
   * Replace key, the last step: the replaced key's line is removed from the account's ~/.ssh/authorized_keys, over a
   * connection made with the machine's NEW credential (so the new one is proven to work first), or kept. Either way
   * the machine no longer offers it. Refused when it is the key the machine signs in with now. Answers how many lines
   * were removed.
   */
  async settleReplacedKey(machineId: string, actorId: string, action: 'remove' | 'keep'): Promise<number> {
    const record = await this.record(machineId);
    if (record === null) throw new SshMachineRefusal('not_found', 'No such SSH machine.');
    const replaced = record.replacedKey;
    if (replaced === null) throw new SshMachineRefusal('validation', 'No replaced key is waiting on this machine.');
    let removed = 0;
    if (action === 'remove') {
      const { connection, auth } = await this.#connectSaved(machineId);
      try {
        if (publicKeyOf(auth)?.blob === replaced.blob)
          throw new SshMachineRefusal('validation', 'That is the key the machine signs in with now: it is kept.');
        const said = await SshMachines.#script(
          connection,
          REMOVE_KEY(replaced),
          'The old key could not be removed from authorized_keys',
        );
        removed = Number(/removed (\d+)$/.exec(said)?.[1] ?? '0');
      } finally {
        connection.close();
      }
    }
    await this.#db
      .updateTable('machine_ssh')
      .set({ replaced_public_key: null })
      .where('machine_id', '=', machineId)
      .execute();
    await logEvent(
      this.#db,
      machineId,
      actorId,
      action === 'remove' ? 'machine.ssh.key.removed' : 'machine.ssh.key.kept',
      { key: replaced.fingerprint, ...(action === 'remove' ? { lines: removed, file: '~/.ssh/authorized_keys' } : {}) },
    );
    return removed;
  }

  /** Revoke: the credential is wiped and the connection closed (the rows stay, for their history). */
  async wipe(machineId: string): Promise<void> {
    await this.#db
      .updateTable('machine_ssh')
      .set({ credential_sealed: null, public_key: null, replaced_public_key: null })
      .where('machine_id', '=', machineId)
      .execute();
    this.#drop(machineId);
  }

  /** Redoes a machine's probe in the background when its last one is stale (once at a time per machine). */
  refreshSoon(machineId: string): void {
    if (this.#pool.has(machineId)) return;
    void this.#refresh(machineId);
  }

  /**
   * Redoes a machine's probe when its last one is stale, once at a time per machine (a second caller shares the run).
   * Answers the message of a refusal that came before any probe (its credential could not be opened), else null: what
   * the probe found is recorded.
   */
  #refresh(machineId: string): Promise<string | null> {
    const running = this.#refreshing.get(machineId);
    if (running !== undefined) return running;
    const run = (async (): Promise<string | null> => {
      try {
        const record = await this.record(machineId);
        const at = record?.lastProbeAt?.getTime() ?? 0;
        const freshFor = record?.lastProbeOk === true ? PROBE_FRESH_MS : FAILED_PROBE_FRESH_MS;
        if (record === null || !record.hasCredential || this.#now().getTime() - at < freshFor) return null;
        await this.retest(machineId);
        return null;
      } catch (error) {
        // Recorded by the probe where it could be; a refusal before it goes to whoever waits.
        return error instanceof SshMachineRefusal ? error.message : 'The machine could not be tested.';
      } finally {
        this.#refreshing.delete(machineId);
      }
    })();
    this.#refreshing.set(machineId, run);
    return run;
  }

  /**
   * Whether the machine can be reached now, for an agent (who acts on the answer at once, where the Machines page shows
   * a background re-probe on its next list): online as `online` says; otherwise a stale probe is redone first (the
   * same run as `refreshSoon`'s) and waited for up to `waitMs`. A probe that passes makes it online; one still running
   * then answers the last probe's result, however old; one that failed (or a failed probe younger than
   * PROBE_FRESH_MS, not redone) answers why. A machine without its credential, or whose host key changed, is not
   * probed.
   */
  async reachability(record: SshMachineRecord, waitMs = FRESHEN_WAIT_MS): Promise<SshReachability> {
    if (this.online(record)) return { online: true, reason: null };
    if (!record.hasCredential) return { online: false, reason: 'The machine’s credential was removed.' };
    if (record.lastProblem === 'host_key_changed')
      return { online: false, reason: `${PROBE_MESSAGE.host_key_changed} A person must re-pin it in Machines.` };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<{ readonly waited: true }>((resolve) => {
      timer = setTimeout(() => {
        resolve({ waited: true });
      }, waitMs);
      timer.unref();
    });
    const ended = await Promise.race([this.#refresh(record.machineId), waited]);
    clearTimeout(timer);
    const now = (await this.record(record.machineId)) ?? record;
    if (this.online(now)) return { online: true, reason: null };
    const timedOut = typeof ended === 'object' && ended !== null;
    if (typeof ended === 'string') return { online: false, reason: ended };
    // Its probe did not finish in time: the last one's result stands.
    if (timedOut && now.lastProbeOk === true) return { online: true, reason: null };
    return {
      online: false,
      reason:
        now.lastProblem !== null
          ? PROBE_MESSAGE[now.lastProblem]
          : timedOut
            ? PROBE_MESSAGE.timeout
            : PROBE_MESSAGE.unreachable,
    };
  }

  /** Connected now (a pooled connection is open), or probed fine within the last five minutes. */
  online(record: SshMachineRecord): boolean {
    if (this.#pool.has(record.machineId)) return true;
    const at = record.lastProbeAt?.getTime();
    return record.lastProbeOk === true && at !== undefined && this.#now().getTime() - at < PROBE_FRESH_MS;
  }

  /** The machine's connection: the pooled one, or a new one (refused, and recorded, when its host key changed). */
  async #connect(machineId: string): Promise<SshConnection> {
    const { endpoint } = await this.#endpointOf(machineId);
    let connection: SshConnection;
    try {
      connection = await SshConnection.connect(endpoint);
    } catch (error) {
      if (error instanceof SshConnectFailure) {
        await this.#recordProbe(machineId, { ok: false, problem: error.problem, presented: error.presented });
        throw new SshMachineRefusal(
          error.problem === 'host_key_changed' ? 'host_key' : 'unreachable',
          PROBE_MESSAGE[error.problem],
          error.problem,
        );
      }
      throw error;
    }
    const groups = this.#groupsOf(machineId);
    await groups.reap(connection);
    await this.#recordProbe(machineId, { ok: true, problem: null, presented: null });
    connection.onClose(() => {
      const pooled = this.#pool.get(machineId);
      if (pooled === undefined) return;
      void pooled.connection.then((current) => {
        if (current === connection && this.#pool.get(machineId) === pooled) {
          clearTimeout(pooled.idle);
          this.#pool.delete(machineId);
        }
      });
    });
    return connection;
  }

  #groupsOf(machineId: string): RemoteGroups {
    let groups = this.#groups.get(machineId);
    if (groups === undefined) {
      groups = new RemoteGroups();
      this.#groups.set(machineId, groups);
    }
    return groups;
  }

  /** Takes the pooled connection (made when there is none, or it dropped); `release` hands it back. */
  async #take(machineId: string): Promise<{ readonly connection: () => Promise<SshConnection>; release(): void }> {
    let pooled = this.#pool.get(machineId);
    if (pooled === undefined) {
      const made: Pooled = { connection: this.#connect(machineId), users: 0, idle: undefined };
      made.connection.catch(() => {
        if (this.#pool.get(machineId) === made) this.#pool.delete(machineId);
      });
      this.#pool.set(machineId, made);
      pooled = made;
    }
    pooled.users += 1;
    clearTimeout(pooled.idle);
    await pooled.connection;
    const holder = pooled;
    let released = false;
    const current = async (): Promise<SshConnection> => {
      const live = this.#pool.get(machineId);
      if (live !== undefined) {
        const connection = await live.connection;
        if (connection.connected) return connection;
      }
      // Dropped since: connect again, once, for this call.
      const again: Pooled = { connection: this.#connect(machineId), users: holder.users, idle: undefined };
      this.#pool.set(machineId, again);
      return again.connection;
    };
    return {
      connection: current,
      release: () => {
        if (released) return;
        released = true;
        const live = this.#pool.get(machineId);
        if (live === undefined) return;
        live.users = Math.max(0, live.users - 1);
        if (live.users > 0) return;
        live.idle = setTimeout(() => {
          if (this.#pool.get(machineId) !== live || live.users > 0) return;
          this.#pool.delete(machineId);
          void live.connection.then((connection) => {
            connection.close();
          });
        }, IDLE_CLOSE_MS);
        live.idle.unref();
      },
    };
  }

  #drop(machineId: string): void {
    const pooled = this.#pool.get(machineId);
    this.#pool.delete(machineId);
    if (pooled === undefined) return;
    clearTimeout(pooled.idle);
    void pooled.connection.then(
      (connection) => {
        connection.close();
      },
      () => undefined,
    );
  }

  /**
   * A tool host on the machine in `folder` (its own folder or one inside it), on the pooled connection. Disposing it
   * stops its commands and hands the connection back.
   */
  async openHost(
    machineId: string,
    folder: string,
    options: {
      readonly permissions?: GateOptions | PermissionGate;
      readonly checkpoints?: { readonly sessionId: string };
      readonly protectedPaths?: readonly string[];
    } = {},
  ): Promise<SshToolHost> {
    const record = await this.record(machineId);
    if (record === null) throw new SshMachineRefusal('not_found', 'No such SSH machine.');
    const inside = folderInside(record.folder, folder);
    if (inside === null)
      throw new SshMachineRefusal('validation', `The folder must be ${record.folder} or a folder inside it.`);
    const taken = await this.#take(machineId);
    try {
      const os = (await this.#db.selectFrom('machines').select('os').where('id', '=', machineId).executeTakeFirst())
        ?.os;
      const host = await createSshToolHost({
        connection: taken.connection,
        root: inside,
        platform: os ?? 'linux',
        groups: this.#groupsOf(machineId),
        ...(options.permissions === undefined ? {} : { permissions: options.permissions }),
        ...(options.checkpoints === undefined ? {} : { checkpoints: options.checkpoints }),
        ...(options.protectedPaths === undefined ? {} : { protectedPaths: options.protectedPaths }),
      });
      const dispose = host.dispose.bind(host);
      return Object.assign(host, {
        dispose: async () => {
          try {
            await dispose();
          } finally {
            taken.release();
          }
        },
      });
    } catch (error) {
      taken.release();
      throw error;
    }
  }

  /** The open connection's probe (a live machine's facts), when it is connected now. */
  async probeLive(machineId: string): Promise<ProbeResult | null> {
    const pooled = this.#pool.get(machineId);
    if (pooled === undefined) return null;
    const record = await this.record(machineId);
    if (record === null) return null;
    return probeOn(await pooled.connection, record.folder);
  }

  close(): void {
    for (const machineId of [...this.#pool.keys()]) this.#drop(machineId);
    this.#pending.clear();
  }
}
