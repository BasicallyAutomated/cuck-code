/**
 * Paired machines (A3.1–A3.3, A3.7; DESIGN.md § Architecture › Machines): the machines a person may see, with the
 * level they hold on each, its owner's opt-in, its rules and its leases, and the owner's controls — a pairing code
 * for `cuck worker pair`, the opt-in, rules, ending a lease, the kill switch and revoking.
 *
 * Who sees what: a machine shows to its owner and to anyone holding a level above none on it; the rest are only
 * counted (`hidden`). Its rules and every open lease show to its owner and the server's admins (`canManage`); anyone
 * else sees only their own leases. Every write is the server's to allow (owner or server admin).
 */
import type { CodeTerminal } from './code.ts';
import type { SshHostKeyView } from './ssh-targets.ts';
import type { Id, IsoTimestamp } from './common.ts';
import type {
  CreateWorkingTreeRequest,
  DeviceInputSources,
  DeviceWorktrees,
  ProjectWorktrees,
  PushWorkingTreeRequest,
  PushWorkingTreeResult,
  SetDeviceInputSourceRequest,
  SyncWorkingTreeRequest,
  SyncWorkingTreeResult,
  UpdateWorktreeInputsRequest,
  WipeWorkingTreesAnswer,
  WipeWorkingTreesRequest,
  WorkingTree,
  WorktreeInputs,
} from './worktrees.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

/** none < sandbox (create containers) < direct (tool-host as the login user) < full (a shell). */
export type MachineAccessLevel = 'none' | 'sandbox' | 'direct' | 'full';

/** A level a rule grants or denies (never `none`). */
export type MachineRuleLevel = Exclude<MachineAccessLevel, 'none'>;

/** Why the caller holds the level they hold (the panel words it). */
export type MachineLevelReason =
  | 'off'
  | 'revoked'
  | 'owner'
  | 'granted'
  | 'no_rule'
  | 'denied'
  | 'hub_host'
  | 'kiosk'
  /** An AutoHUB agent: AutoHUB grants this app no more (L.20). */
  | 'hub_limit'
  /** Accounts phase 5: no admin assigned it to the caller (such a machine is only counted, in `hidden`). */
  | 'unassigned'
  /**
   * Accounts phase 5: the caller, not an admin and not who paired it (`owner`), holds it because an admin assigned it
   * to them (`assigned`) or AutoHUB's Stockyard did (`stockyard`); the level is still the machine's own.
   */
  | 'assigned'
  | 'stockyard';

/** How an AutoHUB agent is reached (L.20): its own SSH tunnel, its tool-host on the LAN, or relayed by the hub. */
export type MachineHubRoute = 'ssh' | 'lan-tool-host' | 'relay';

/** One of an AutoHUB agent's device notes, as the hub keeps it (P.23). */
export interface MachineHubNote {
  readonly id: string;
  readonly body: string;
  readonly authorName: string;
  /** An AI agent wrote it. */
  readonly ai: boolean;
  readonly updatedAt: IsoTimestamp;
}

/**
 * L.20: the machine is one of the AutoHUB agents the linked hub offers this app ("from AutoHUB"). AutoHUB decides at
 * every lease; `maxLevel` is the most it offers here. `merged`: the agent is a machine paired here (this app's own
 * machine), shown once, its own ceiling deciding.
 */
export interface MachineHubView {
  readonly agentId: string;
  readonly merged: boolean;
  readonly maxLevel: MachineAccessLevel;
  readonly routes: readonly MachineHubRoute[];
  /** P.23: its notes, from AutoHUB's note store (changed on its device page there). */
  readonly notes: readonly MachineHubNote[];
  /** The AutoHUB organization the agent is paired to (absent until the hub says). */
  readonly businessId?: string;
  /** Accounts phase 5c: the paired hub that offers it (its link). Absent from an older server. */
  readonly linkId?: string;
  /** What that hub calls itself; null when unknown. Absent from an older server. */
  readonly hubName?: string | null;
  /**
   * The name of the business `businessId` names, from that hub's directory (link 2.12); null when unknown (no
   * `businessId`, or the hub's directory does not list that business). Absent from an older server.
   */
  readonly businessName?: string | null;
  /**
   * How many commands may go through AutoHUB to it at once (its relay slots, the hub's per-machine setting; set with
   * `PATCH /v1/machines/:id { relaySlots }`). Absent: a hub that does not take the setting (the agent's own 16).
   */
  readonly relaySlots?: number;
}

/**
 * How a machine came to be paired (hub-linked workers, 2026-11-21; machines migration 0010):
 *  - `code`:  a person's pairing code typed into `cuck worker pair` (every machine paired before 0010);
 *  - `hub`:   a BUILT-IN worker (the tool host inside an AutoHUB agent, no CLI) paired with a code the linked hub minted
 *             for that agent over the app link (packages/sdk/src/hub/app-link/hub-workers.ts › `workers.pairingCode`):
 *             accepted at once (no Accept step), at the lowest working ceiling (`sandbox`), owned by the person the app
 *             belongs to, named after the agent's hostname, one machine per `autohubDeviceId`;
 *  - `lease`: an L.20 agent's tool host that paired on the LAN with a code the app vouched for one lease
 *             (server/features/machines/pairing.ts › vouchPairingCode), bound to that agent's entry.
 */
export type MachinePairedVia = 'code' | 'hub' | 'lease';
export const MACHINE_PAIRED_VIA = ['code', 'hub', 'lease'] as const satisfies readonly MachinePairedVia[];

/**
 * How a machine reaches this app now (off-LAN workers through AutoHUB, ledger A5.38):
 *  - `host`:      this app's own machine
 *  - `direct`:    its worker dialled this app's worker gateway on the network
 *  - `hub`:       its worker is connected through the linked AutoHUB (the agent's own link; end-to-end encrypted: the
 *                 hub carries the TLS bytes and cannot read them)
 *  - `hub-relay`: an AutoHUB agent whose worker is not connected; leases reach it through AutoHUB one at a time
 *  - `ssh`:       reached over plain SSH from this app
 */
export type MachineRoute = 'host' | 'direct' | 'hub' | 'hub-relay' | 'ssh';
export const MACHINE_ROUTES = ['host', 'direct', 'hub', 'hub-relay', 'ssh'] as const satisfies readonly MachineRoute[];

/** How a machine is connected now (`MachineEntry.connection`). */
export interface MachineConnection {
  readonly route: MachineRoute;
  /** Since when (absent for `host`, and when it is not known). */
  readonly since?: IsoTimestamp;
}

/** How a worker last connected, for an offline one (`MachineEntry.lastRoute`). */
export type MachineWorkerRoute = 'direct' | 'hub';
export const MACHINE_WORKER_ROUTES = ['direct', 'hub'] as const satisfies readonly MachineWorkerRoute[];

/**
 * An AutoHUB agent's id as this app keeps it (`autohubDeviceId`): 1–128 of letters, digits, `_`, `.`, `:` or `-`, the
 * rule the app link already applies to an agent id (`hubMachines`' `agentId`, packages/sdk/src/hub/app-link/leases.ts;
 * packages/sdk/src/hub/app-link/hub-workers.ts keeps its own copy: the SDK imports nothing outside its package).
 */
export const AUTOHUB_DEVICE_ID_PATTERN = /^[\w.:-]{1,128}$/;
export const isAutohubDeviceId = (value: string): boolean => AUTOHUB_DEVICE_ID_PATTERN.test(value);

/** One open lease: a worker session someone holds at a level. */
export interface MachineLeaseView {
  readonly id: Id;
  readonly userId: Id;
  /** The caller holds it. */
  readonly mine: boolean;
  readonly level: MachineRuleLevel;
  readonly purpose: string;
  /** The project folder on the worker. */
  readonly root: string;
  readonly startedAt: IsoTimestamp;
}

/** How an SSH machine is signed in to: a key made here, a pasted private key, or a project secret holding one. */
export type SshMachineAuth = 'generated' | 'key' | 'secret';

/**
 * Why an SSH machine is not reachable, or why its last test failed: its host key is not the pinned one (refused
 * until a person re-pins it), the machine refused the key, the key could not be read, the machine did not answer,
 * it has no SFTP, no POSIX shell, or the folder is not there.
 */
export type SshMachineProblem =
  | 'host_key_changed'
  | 'auth_failed'
  | 'credential_refused'
  | 'unreachable'
  | 'timeout'
  | 'no_sftp'
  | 'not_posix'
  | 'no_folder';

/** What the machine list says of an SSH machine now. */
export type SshMachineState = 'reachable' | 'unreachable' | 'host_key_changed';

/** An SSH machine (no pairing, nothing installed on it): where it is, how it is signed in to, its pinned key. */
export interface MachineSshView {
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly auth: SshMachineAuth;
  /** The pinned host key (its fingerprint is what a person checks). */
  readonly hostKey: SshHostKeyView;
  /** A generated key's public line, for the account's `authorized_keys` (null otherwise). */
  readonly publicKey: string | null;
  /** The project secret holding the key, by name (auth `secret`). */
  readonly secret: { readonly projectId: Id; readonly name: string } | null;
  /** The folder on the machine its projects live in (absolute); sessions work in it or a folder inside it. */
  readonly folder: string;
  readonly state: SshMachineState;
  /** Why it is not reachable (null when it is, or was never tested since it was added). */
  readonly problem: SshMachineProblem | null;
  /** The fingerprint the machine presented instead of the pinned one (state `host_key_changed`). */
  readonly presentedFingerprint: string | null;
  readonly lastProbeAt: IsoTimestamp | null;
  /**
   * The sign-in key replaced last (Replace key), while its line may still be in the account's authorized_keys: its
   * owner removes it there or keeps it (POST …/ssh/replaced-key). Null when there is none.
   */
  readonly replacedKey: SshReplacedKey | null;
}

/** A sign-in key's public half: `ssh-ed25519 AAAA…` and its SHA-256 fingerprint (never a private key). */
export interface SshReplacedKey {
  readonly line: string;
  readonly fingerprint: string;
}

export interface MachineEntry {
  readonly id: Id;
  readonly name: string;
  readonly os: string;
  readonly arch: string;
  readonly toolHostVersion: string;
  /** The server's own host (Direct and Full are refused there). */
  readonly isHubHost: boolean;
  /** The caller paired it. */
  readonly mine: boolean;
  /** Its worker is connected now. */
  readonly online: boolean;
  /** The owner's opt-in: off, nobody may use it. */
  readonly workerEnabled: boolean;
  readonly gpu: boolean;
  readonly sandboxes: boolean;
  /** The caller's level on it, and why. */
  readonly level: MachineAccessLevel;
  readonly levelReason: MachineLevelReason;
  /** The caller may change it (its owner or a server admin): the opt-in, revoke, every lease. */
  readonly canManage: boolean;
  /** Open leases: every one for a manager, the caller's own otherwise. */
  readonly leases: readonly MachineLeaseView[];
  readonly lastSeenAt: IsoTimestamp;
  /**
   * Local mode only (L.8): the machine's own ceiling, the highest level the app may use it at (sandbox by default).
   */
  readonly ceiling?: MachineAccessLevel;
  /** L.20: present when the machine comes from the linked AutoHUB (one of its agents). */
  readonly hub?: MachineHubView;
  /** How it was paired (absent from an older server: read it as `code`). */
  readonly pairedVia?: MachinePairedVia;
  /**
   * The AutoHUB agent this machine is (its Agent id, the id the hub's `hubMachines` entries call `agentId`): present for
   * a built-in worker (`pairedVia` `hub`). One machine per id: re-pairing the same agent replaces this machine's device
   * key (the old key stops working), never adds a second entry.
   */
  readonly autohubDeviceId?: string;
  /** Present for an SSH machine (reached over plain SSH from this app, no pairing). */
  readonly ssh?: MachineSshView;
  /** An SSH machine's command rules: the app's built-in deny patterns, which are off on it, and its own. */
  readonly commandRules?: MachineCommandRulesView;
  /** How it is connected now; null: not connected. Absent from an older server (read `online`). */
  readonly connection?: MachineConnection | null;
  /** How its worker last connected (`direct` or `hub`), for an offline worker. */
  readonly lastRoute?: MachineWorkerRoute;
  /** The machine (`MachineDevice`) this connection is one of. Absent from an older server. */
  readonly deviceId?: Id;
}

/**
 * A machine's own command rules (2026-12-21). Every command the app runs on the SSH machine checks them: `lifted` are built-in deny patterns
 * turned off on it; `deny` are its own patterns, on top. Its owner's or a server admin's to change.
 */
export interface MachineCommandRules {
  readonly lifted: readonly string[];
  readonly deny: readonly string[];
}

/** The rules as the machine shows them: with the whole built-in list, in order (each on unless in `lifted`). */
export interface MachineCommandRulesView extends MachineCommandRules {
  readonly builtIn: readonly string[];
}

/** What GET /v1/machines answers. */
export interface MachinesData {
  readonly machines: readonly MachineEntry[];
  /** Machines that exist but the caller may not see (counted, never named). */
  readonly hidden: number;
  readonly generatedAt: IsoTimestamp;
  /** The machines these connections are (each connection is one of them; a machine may have none yet). Absent from an older server. */
  readonly devices?: readonly MachineDevice[];
}

/** A pairing code: shown once, used once, for ten minutes (`cuck worker pair <code>`). */
export interface MachinePairingCode {
  readonly code: string;
  readonly expiresAt: IsoTimestamp;
  /** L.18: the LAN page is open with no password (allowed; a password is strongly recommended). */
  readonly warnings?: readonly ControlWarning[];
}

/**
 * PATCH /v1/machines/:machineId: the opt-in and, in local mode, the ceiling (at least one). Off, or a lower ceiling,
 * ends at once every lease above what is now allowed.
 */
export interface UpdateMachineRequest {
  readonly workerEnabled?: boolean;
  readonly ceiling?: MachineAccessLevel;
  /** An AutoHUB agent's relay slots, 1 to 64 (only where its `hub.relaySlots` is present): kept by the hub. */
  readonly relaySlots?: number;
  /** An SSH machine's command rules, whole (its owner's or a server admin's): the next command on it gets them. */
  readonly commandRules?: MachineCommandRules;
}

/** What the kill switch answers: how many leases it ended. */
export interface MachineKillResult {
  readonly ended: number;
}

/** What a control answer warns about (L.18): the LAN page is open with no password, so anyone on the network can do this. */
export type ControlWarning = 'no-password';

/** Why the worker gateway is not serving although workers are accepted. */
export type WorkerGatewayProblem = 'no-network' | 'bind-failed' | 'engine-unavailable' | 'not-local';

/**
 * GET/PATCH /v1/worker-gateway (L.18, local mode): the worker gateway, where paired workers dial in over the network.
 * Workers authenticate with their own device key; the gateway's ONE certificate is pinned by each worker at pairing
 * (`--pin <fingerprint>`). Accept workers off: every worker, new or paired, is refused at connect and the gateway
 * stops listening.
 */
export interface WorkerGateway {
  readonly acceptWorkers: boolean;
  /** Listening now, on the LAN page's interface. */
  readonly running: boolean;
  /** `https://<address>:<port>`, the `--hub` a worker pairs with; null when not running. */
  readonly url: string | null;
  /** The certificate's SHA-256, `AB:CD:…`, the `--pin` a worker pairs with; null in server mode. */
  readonly fingerprint: string | null;
  readonly problem: WorkerGatewayProblem | null;
  readonly warnings: readonly ControlWarning[];
}

/** PATCH /v1/worker-gateway. */
export interface UpdateWorkerGatewayRequest {
  readonly acceptWorkers: boolean;
}

/**
 * Which road a command takes (L.20): `tool`, a tool call (`cmd.run`) in a lease's worker session (on an AutoHUB
 * agent, its tool-host on the LAN when the hub offers it and this app's gateway serves, else relayed through the hub);
 * `shell`, a command over an AutoHUB agent's own SSH (shells, files, services, machine settings; Full only).
 */
export type MachineCommandJob = 'tool' | 'shell';

/** How a command reached its machine: its own connection, the hub's relay, the LAN gateway, or the agent's SSH. */
export type MachineCommandRoad = 'worker' | 'relay' | 'lan-tool-host' | 'ssh';

/**
 * POST /v1/machines/:machineId/commands: one command, in a lease opened for it and ended after it (audited like every
 * lease call). `tool` needs `root` (a folder the worker allows) and runs at `level` (Sandbox by default); `shell` runs
 * at Full.
 */
export interface RunMachineCommandRequest {
  readonly command: string;
  readonly job: MachineCommandJob;
  readonly level?: MachineRuleLevel;
  readonly root?: string;
  readonly timeoutMs?: number;
}

/** What one command answered. `ran` false: it did not run (`error` says why); else its exit and output. */
export interface RunMachineCommandResult {
  readonly road: MachineCommandRoad;
  readonly leaseId: Id;
  readonly ran: boolean;
  readonly exitCode: number | null;
  /** stdout then stderr (a shell's combined output). */
  readonly output: string;
  readonly truncated: boolean;
  readonly ms: number;
  readonly error: string | null;
}

/**
 * POST /v1/machines/:machineId/terminals (L.20, cc232): an interactive terminal over an AutoHUB agent's SSH, in a Full
 * lease of its own the hub grants. It streams like a Code terminal (`code.terminal.*` on the channel
 * `terminal:machine.<machineId>:<terminalId>`; its `projectId` is `machine.<machineId>`); the lease ends with it.
 */
export interface OpenMachineTerminalRequest {
  readonly cols: number;
  readonly rows: number;
}

/** The credential an SSH machine is added (or changed) with. */
export type SshMachineCredential =
  /** A key pair made by POST /v1/machines/ssh/keys (its public line goes in the account's authorized_keys). */
  | { readonly kind: 'generated'; readonly keyId: string }
  /** An OpenSSH private key, pasted (never answered back), with its passphrase when it has one. */
  | { readonly kind: 'key'; readonly privateKey: string; readonly passphrase?: string }
  /** A project secret holding an OpenSSH private key, by name (opened at each connect, never stored here). */
  | { readonly kind: 'secret'; readonly projectId: Id; readonly name: string; readonly passphrase?: string };

/** POST /v1/machines/ssh/keys: a new key pair, held by the app until an add uses it (30 minutes). */
export interface SshMachineKey {
  readonly keyId: string;
  /** `ssh-ed25519 AAAA… cuck-ssh-machine`: the line to put in the account's authorized_keys. */
  readonly publicKey: string;
}

/** POST /v1/machines/ssh/host-keys: read a machine's host keys for a person to confirm (none is trusted yet). */
export interface ScanSshMachineKeysRequest {
  readonly host: string;
  readonly port: number;
}

export interface ScanSshMachineKeysResult {
  readonly keys: readonly SshHostKeyView[];
}

/** An SSH machine as it is being added: tested (POST …/ssh/test) before it is saved (POST /v1/machines/ssh). */
export interface SshMachineDraft {
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly credential: SshMachineCredential;
  /** The host key line the person confirmed (`ssh-ed25519 AAAA…`), pinned. */
  readonly hostKey: string;
  /** The folder on the machine its projects live in (absolute). */
  readonly folder: string;
}

/** What a test found: who and what the machine is, and whether it can be used. */
export interface SshMachineTestResult {
  readonly ok: boolean;
  readonly problem: SshMachineProblem | null;
  readonly presentedFingerprint: string | null;
  /** `whoami`. */
  readonly user: string | null;
  /** `uname -sm`. */
  readonly system: string | null;
  /** `git --version` (null: no git there; the git tools are then unavailable). */
  readonly git: string | null;
  /** The folder's real path on the machine. */
  readonly folder: string | null;
}

/** POST /v1/machines/ssh: tested again, saved only when the test passes. Sandbox is not offered (no containers). */
export interface CreateSshMachineRequest extends SshMachineDraft {
  readonly name: string;
  readonly ceiling: 'direct' | 'full';
}

/**
 * PATCH /v1/machines/:machineId/ssh: the folder, the credential, or the pinned host key (a key the person confirmed
 * after it changed). Each change is tested before it is saved; a failed test answers `ssh_<problem>` (409), e.g.
 * `ssh_no_folder` when the folder is not there (a rebuilt machine has lost it).
 */
export interface UpdateSshMachineRequest {
  readonly folder?: string;
  readonly credential?: SshMachineCredential;
  readonly hostKey?: string;
  /**
   * Make the folder (this one, or the machine's own) before the test, as the machine's account (`mkdir -p` over the
   * same SSH connection): the answer to `ssh_no_folder` when the person wants it there. Only with another change.
   */
  readonly createFolder?: boolean;
}

/**
 * Replace key (2026-11-30), its machine's OWNER's only, each step in the machine's events:
 *  - POST /v1/machines/:machineId/ssh/credential-test: signs in to the saved machine with another credential and
 *    probes it; nothing changes (the machine keeps its own credential);
 *  - POST /v1/machines/:machineId/ssh/authorized-keys: appends that credential's public line to the account's
 *    ~/.ssh/authorized_keys over the CURRENT credential's connection (optional; nothing else changes);
 *  - PATCH /v1/machines/:machineId/ssh `{ credential }`: the switch, tested first (a failed test keeps the old one,
 *    answered `ssh_<problem>`); the replaced key is then the machine's `replacedKey`;
 *  - POST /v1/machines/:machineId/ssh/replaced-key: removes the replaced key's line from authorized_keys, over a
 *    connection made with the NEW credential, or keeps it.
 */
export interface SshMachineCredentialRequest {
  readonly credential: SshMachineCredential;
}

/** POST …/ssh/authorized-keys: the public line appended, and whether it was added (false: it was there already). */
export interface InstallSshMachineKeyResult {
  readonly publicKey: string;
  readonly fingerprint: string;
  readonly added: boolean;
}

/** POST …/ssh/replaced-key: remove the replaced key's line from authorized_keys, or keep it there. */
export interface SettleSshMachineReplacedKeyRequest {
  readonly action: 'remove' | 'keep';
}

export interface SettleSshMachineReplacedKeyResult {
  /** Lines removed from ~/.ssh/authorized_keys (0 when kept, or when it was not there). */
  readonly removed: number;
  readonly machine: MachineEntry;
}

/**
 * What a machine is (2026-11-28): a computer of its own, a virtual machine or a container on another machine here, or a server at a
 * cloud provider. `unknown` until someone says.
 */
export type MachineDeviceKind = 'unknown' | 'physical' | 'vm' | 'container' | 'cloud';
export const MACHINE_DEVICE_KINDS = [
  'unknown',
  'physical',
  'vm',
  'container',
  'cloud',
] as const satisfies readonly MachineDeviceKind[];

/** A machine's hardware, measured over one of its connections (`measureMachineDevice`) or typed. Unknown: null/empty. */
export interface MachineHardware {
  readonly cpu: string | null;
  readonly cores: number | null;
  readonly threads: number | null;
  readonly memoryGiB: number | null;
  /** Each GPU as its maker names it, with its memory when known ("NVIDIA GeForce RTX 5090, 32607 MiB"). */
  readonly gpus: readonly string[];
  /** Each disk ("nvme0n1 1.9T INTEL SSDPEKNW020T8"). */
  readonly storage: readonly string[];
  /** The operating system and its version. */
  readonly os: string | null;
  /** When it was measured; null when typed. */
  readonly measuredAt: IsoTimestamp | null;
}

/**
 * One machine (2026-11-28): the
 * computer itself, with every way this app reaches it (`routes`: each a `MachineEntry`, an SSH machine, an AutoHUB
 * agent or a paired worker), what it is and what it runs on. A new connection joins the machine it belongs to by
 * itself (its address, with no other hostname claimed); one can be moved to another machine or separated by hand.
 */
export interface MachineDevice {
  readonly id: Id;
  readonly name: string;
  readonly kind: MachineDeviceKind;
  /** The machine it runs on (a VM's or a container's host), or null. */
  readonly runsOn: Id | null;
  /** Its id on that host ("VM 104", "CT 100"), or null. */
  readonly guestId: string | null;
  /** What it is for, in a line ("Proxmox node", "the office router"), or null. */
  readonly role: string | null;
  readonly hardware: MachineHardware | null;
  /** Its connections: the ids of its `MachineEntry` rows, the first the one used by default (empty: none yet). */
  readonly routes: readonly Id[];
}

/** POST /v1/machine-devices: a machine with no connection yet (one that is off, or reached later). */
export interface CreateMachineDeviceRequest {
  readonly name: string;
  readonly kind?: MachineDeviceKind;
  readonly runsOn?: Id | null;
  readonly guestId?: string | null;
  readonly role?: string | null;
}

/** What the hardware of a machine is typed as (no `measuredAt`: a typed value is not a measurement). */
export interface MachineHardwareInput {
  readonly cpu?: string | null;
  readonly cores?: number | null;
  readonly threads?: number | null;
  readonly memoryGiB?: number | null;
  readonly gpus?: readonly string[];
  readonly storage?: readonly string[];
  readonly os?: string | null;
}

/** PATCH /v1/machine-devices/:deviceId: what it is, at least one field; null clears. */
export interface UpdateMachineDeviceRequest {
  readonly name?: string;
  readonly kind?: MachineDeviceKind;
  readonly runsOn?: Id | null;
  readonly guestId?: string | null;
  readonly role?: string | null;
  readonly hardware?: MachineHardwareInput | null;
}

/** DELETE /v1/machine-devices/:deviceId: only a machine with no connection (its connections are revoked, not lost here). */
export interface DeleteMachineDeviceResult {
  readonly id: Id;
}

/** POST /v1/machine-devices/:deviceId/routes: this connection is this machine (moved from the one it was on). */
export interface AddMachineDeviceRouteRequest {
  readonly machineId: Id;
}

/** POST /v1/machine-devices/:deviceId/measure: read its hardware over one connection (default: the first that takes a shell). */
export interface MeasureMachineDeviceRequest {
  readonly machineId?: Id;
}

/** Where a person's hold on a machine came from (accounts phase 5): an admin's hand, or the hub's Stockyard. */
export type MachineAssignmentOrigin = 'manual' | 'stockyard';

/** One person a machine is assigned to (accounts phase 5). */
export interface MachineHolder {
  readonly userId: Id;
  readonly origin: MachineAssignmentOrigin;
  /** Who assigned it: a person's id, `stockyard:<hub link>` for a hub's Stockyard, or null. */
  readonly assignedBy: string | null;
  readonly assignedAt: IsoTimestamp;
}

/**
 * GET /v1/machines/:machineId/holders, and what assigning or unassigning answers: the people the machine is assigned
 * to (this app's admins only; an admin holds every machine without one).
 */
export interface MachineHolders {
  readonly machineId: Id;
  readonly holders: readonly MachineHolder[];
}

/** POST /v1/machines/:machineId/holders: an admin assigns the machine to a person by hand (Stockyard never undoes it). */
export interface AssignMachineRequest {
  readonly userId: Id;
}

/** One machine assigned to a person. */
export interface PersonMachine {
  readonly machineId: Id;
  readonly name: string;
  readonly origin: MachineAssignmentOrigin;
  readonly assignedAt: IsoTimestamp;
}

/** GET /v1/machines/people/:userId: the machines assigned to a person (this app's admins only; for People). */
export interface PersonMachines {
  readonly userId: Id;
  readonly machines: readonly PersonMachine[];
}

// @gen:types

export const machinesApi = defineApi({
  endpoints: {
    listMachines: endpoint.get('/v1/machines').returns<MachinesData>(),
    createMachinePairingCode: endpoint.post('/v1/machines/pairing-codes').returns<MachinePairingCode>(),
    updateMachine: endpoint.patch('/v1/machines/:machineId').body<UpdateMachineRequest>().returns<MachineEntry>(),
    endMachineLease: endpoint.delete('/v1/machines/:machineId/leases/:leaseId').returns<MachineEntry>(),
    killMachineLeases: endpoint.post('/v1/machines/:machineId/kill').returns<MachineKillResult>(),
    revokeMachine: endpoint.delete('/v1/machines/:machineId').returns<MachineEntry>(),
    getWorkerGateway: endpoint.get('/v1/worker-gateway').returns<WorkerGateway>(),
    updateWorkerGateway: endpoint
      .patch('/v1/worker-gateway')
      .body<UpdateWorkerGatewayRequest>()
      .returns<WorkerGateway>(),
    runMachineCommand: endpoint
      .post('/v1/machines/:machineId/commands')
      .body<RunMachineCommandRequest>()
      .returns<RunMachineCommandResult>(),
    openMachineTerminal: endpoint
      .post('/v1/machines/:machineId/terminals')
      .body<OpenMachineTerminalRequest>()
      .returns<CodeTerminal>(),
    closeMachineTerminal: endpoint.delete('/v1/machines/:machineId/terminals/:terminalId').returns<CodeTerminal>(),
    createSshMachineKey: endpoint.post('/v1/machines/ssh/keys').returns<SshMachineKey>(),
    scanSshMachineKeys: endpoint
      .post('/v1/machines/ssh/host-keys')
      .body<ScanSshMachineKeysRequest>()
      .returns<ScanSshMachineKeysResult>(),
    testSshMachineDraft: endpoint.post('/v1/machines/ssh/test').body<SshMachineDraft>().returns<SshMachineTestResult>(),
    createSshMachine: endpoint.post('/v1/machines/ssh').body<CreateSshMachineRequest>().returns<MachineEntry>(),
    updateSshMachine: endpoint
      .patch('/v1/machines/:machineId/ssh')
      .body<UpdateSshMachineRequest>()
      .returns<MachineEntry>(),
    testSshMachine: endpoint.post('/v1/machines/:machineId/ssh/test').returns<MachineEntry>(),
    testSshMachineCredential: endpoint
      .post('/v1/machines/:machineId/ssh/credential-test')
      .body<SshMachineCredentialRequest>()
      .returns<SshMachineTestResult>(),
    installSshMachineKey: endpoint
      .post('/v1/machines/:machineId/ssh/authorized-keys')
      .body<SshMachineCredentialRequest>()
      .returns<InstallSshMachineKeyResult>(),
    settleSshMachineReplacedKey: endpoint
      .post('/v1/machines/:machineId/ssh/replaced-key')
      .body<SettleSshMachineReplacedKeyRequest>()
      .returns<SettleSshMachineReplacedKeyResult>(),
    listProjectWorktrees: endpoint.get('/v1/code/projects/:projectId/worktrees').returns<ProjectWorktrees>(),
    getWorktree: endpoint.get('/v1/code/projects/:projectId/worktrees/:treeId').returns<WorkingTree>(),
    createWorktree: endpoint
      .post('/v1/code/projects/:projectId/worktrees')
      .body<CreateWorkingTreeRequest>()
      .returns<WorkingTree>(),
    syncWorktree: endpoint
      .post('/v1/code/projects/:projectId/worktrees/:treeId/sync')
      .body<SyncWorkingTreeRequest>()
      .returns<SyncWorkingTreeResult>(),
    pushWorktree: endpoint
      .post('/v1/code/projects/:projectId/worktrees/:treeId/push')
      .body<PushWorkingTreeRequest>()
      .returns<PushWorkingTreeResult>(),
    wipeWorktree: endpoint
      .post('/v1/code/projects/:projectId/worktrees/:treeId/wipe')
      .body<WipeWorkingTreesRequest>()
      .returns<WipeWorkingTreesAnswer>(),
    wipeProjectWorktrees: endpoint
      .post('/v1/code/projects/:projectId/worktrees/wipe')
      .body<WipeWorkingTreesRequest>()
      .returns<WipeWorkingTreesAnswer>(),
    listDeviceWorktrees: endpoint.get('/v1/machines/:machineId/worktrees').returns<DeviceWorktrees>(),
    wipeDeviceWorktrees: endpoint
      .post('/v1/machines/:machineId/worktrees/wipe')
      .body<WipeWorkingTreesRequest>()
      .returns<WipeWorkingTreesAnswer>(),
    getWorktreeInputs: endpoint.get('/v1/code/projects/:projectId/worktree-inputs').returns<WorktreeInputs>(),
    updateWorktreeInputs: endpoint
      .patch('/v1/code/projects/:projectId/worktree-inputs')
      .body<UpdateWorktreeInputsRequest>()
      .returns<WorktreeInputs>(),
    getDeviceInputSources: endpoint.get('/v1/machines/:machineId/worktree-input-sources').returns<DeviceInputSources>(),
    setDeviceInputSource: endpoint
      .put('/v1/machines/:machineId/worktree-input-sources/:projectId')
      .body<SetDeviceInputSourceRequest>()
      .returns<DeviceInputSources>(),
    createMachineDevice: endpoint
      .post('/v1/machine-devices')
      .body<CreateMachineDeviceRequest>()
      .returns<MachineDevice>(),
    updateMachineDevice: endpoint
      .patch('/v1/machine-devices/:deviceId')
      .body<UpdateMachineDeviceRequest>()
      .returns<MachineDevice>(),
    deleteMachineDevice: endpoint.delete('/v1/machine-devices/:deviceId').returns<DeleteMachineDeviceResult>(),
    addMachineDeviceRoute: endpoint
      .post('/v1/machine-devices/:deviceId/routes')
      .body<AddMachineDeviceRouteRequest>()
      .returns<MachineDevice>(),
    removeMachineDeviceRoute: endpoint
      .delete('/v1/machine-devices/:deviceId/routes/:machineId')
      .returns<MachineDevice>(),
    measureMachineDevice: endpoint
      .post('/v1/machine-devices/:deviceId/measure')
      .body<MeasureMachineDeviceRequest>()
      .returns<MachineDevice>(),
    listMachineHolders: endpoint.get('/v1/machines/:machineId/holders').returns<MachineHolders>(),
    assignMachine: endpoint
      .post('/v1/machines/:machineId/holders')
      .body<AssignMachineRequest>()
      .returns<MachineHolders>(),
    unassignMachine: endpoint.delete('/v1/machines/:machineId/holders/:userId').returns<MachineHolders>(),
    listPersonMachines: endpoint.get('/v1/machines/people/:userId').returns<PersonMachines>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listMachines: (options?: RequestOptions) => request('listMachines', {}, options),
    /** A one-time code for `cuck worker pair <code>` (ten minutes, one use, at most five waiting). */
    createMachinePairingCode: (options?: RequestOptions) => request('createMachinePairingCode', {}, options),
    updateMachine: (machineId: Id, body: UpdateMachineRequest, options?: RequestOptions) =>
      request('updateMachine', { path: { machineId }, body }, options),
    endMachineLease: (machineId: Id, leaseId: Id, options?: RequestOptions) =>
      request('endMachineLease', { path: { machineId, leaseId } }, options),
    /** The kill switch: ends every lease on the machine the caller may end; their commands stop. */
    killMachineLeases: (machineId: Id, options?: RequestOptions) =>
      request('killMachineLeases', { path: { machineId } }, options),
    /** Deletes its device key and closes its connection; it can never connect again (pair it anew). */
    revokeMachine: (machineId: Id, options?: RequestOptions) =>
      request('revokeMachine', { path: { machineId } }, options),
    /** The worker gateway: Accept workers, its address and certificate fingerprint (local mode, L.18). */
    getWorkerGateway: (options?: RequestOptions) => request('getWorkerGateway', {}, options),
    updateWorkerGateway: (body: UpdateWorkerGatewayRequest, options?: RequestOptions) =>
      request('updateWorkerGateway', { body }, options),
    /** One command on a machine in a lease of its own: a tool call, or (an AutoHUB agent) a shell over its SSH. */
    runMachineCommand: (machineId: Id, body: RunMachineCommandRequest, options?: RequestOptions) =>
      request('runMachineCommand', { path: { machineId }, body }, options),
    /** An interactive terminal over an AutoHUB agent's SSH (a Full lease of its own; it streams like a Code terminal). */
    openMachineTerminal: (machineId: Id, body: OpenMachineTerminalRequest, options?: RequestOptions) =>
      request('openMachineTerminal', { path: { machineId }, body }, options),
    closeMachineTerminal: (machineId: Id, terminalId: Id, options?: RequestOptions) =>
      request('closeMachineTerminal', { path: { machineId, terminalId } }, options),
    /** A key pair for a new SSH machine; only its public line is answered. */
    createSshMachineKey: (options?: RequestOptions) => request('createSshMachineKey', {}, options),
    /** A machine's host keys, read for the person to confirm one (never trusted on first use). */
    scanSshMachineKeys: (body: ScanSshMachineKeysRequest, options?: RequestOptions) =>
      request('scanSshMachineKeys', { body }, options),
    /** Signs in to a machine not saved yet and checks it (whoami, uname, git, SFTP, the folder). */
    testSshMachineDraft: (body: SshMachineDraft, options?: RequestOptions) =>
      request('testSshMachineDraft', { body }, options),
    /** Adds an SSH machine: tested again, saved only when it passes. */
    createSshMachine: (body: CreateSshMachineRequest, options?: RequestOptions) =>
      request('createSshMachine', { body }, options),
    updateSshMachine: (machineId: Id, body: UpdateSshMachineRequest, options?: RequestOptions) =>
      request('updateSshMachine', { path: { machineId }, body }, options),
    /** Tests a saved SSH machine again, recording what it found. */
    testSshMachine: (machineId: Id, options?: RequestOptions) =>
      request('testSshMachine', { path: { machineId } }, options),
    /** Replace key: tries another credential on the saved machine; nothing changes. */
    testSshMachineCredential: (machineId: Id, body: SshMachineCredentialRequest, options?: RequestOptions) =>
      request('testSshMachineCredential', { path: { machineId }, body }, options),
    /** Replace key: appends the credential's public line to authorized_keys over the current connection. */
    installSshMachineKey: (machineId: Id, body: SshMachineCredentialRequest, options?: RequestOptions) =>
      request('installSshMachineKey', { path: { machineId }, body }, options),
    /** Replace key: removes the replaced key's line from authorized_keys (over the new key), or keeps it. */
    settleSshMachineReplacedKey: (machineId: Id, body: SettleSshMachineReplacedKeyRequest, options?: RequestOptions) =>
      request('settleSshMachineReplacedKey', { path: { machineId }, body }, options),
    listProjectWorktrees: (projectId: Id, options?: RequestOptions) =>
      request('listProjectWorktrees', { path: { projectId } }, options),
    getWorktree: (projectId: Id, treeId: Id, options?: RequestOptions) =>
      request('getWorktree', { path: { projectId, treeId } }, options),
    createWorktree: (projectId: Id, body: CreateWorkingTreeRequest, options?: RequestOptions) =>
      request('createWorktree', { path: { projectId }, body }, options),
    syncWorktree: (projectId: Id, treeId: Id, body: SyncWorkingTreeRequest, options?: RequestOptions) =>
      request('syncWorktree', { path: { projectId, treeId }, body }, options),
    pushWorktree: (projectId: Id, treeId: Id, body: PushWorkingTreeRequest, options?: RequestOptions) =>
      request('pushWorktree', { path: { projectId, treeId }, body }, options),
    wipeWorktree: (projectId: Id, treeId: Id, body: WipeWorkingTreesRequest, options?: RequestOptions) =>
      request('wipeWorktree', { path: { projectId, treeId }, body }, options),
    wipeProjectWorktrees: (projectId: Id, body: WipeWorkingTreesRequest, options?: RequestOptions) =>
      request('wipeProjectWorktrees', { path: { projectId }, body }, options),
    listDeviceWorktrees: (machineId: Id, options?: RequestOptions) =>
      request('listDeviceWorktrees', { path: { machineId } }, options),
    wipeDeviceWorktrees: (machineId: Id, body: WipeWorkingTreesRequest, options?: RequestOptions) =>
      request('wipeDeviceWorktrees', { path: { machineId }, body }, options),
    getWorktreeInputs: (projectId: Id, options?: RequestOptions) =>
      request('getWorktreeInputs', { path: { projectId } }, options),
    updateWorktreeInputs: (projectId: Id, body: UpdateWorktreeInputsRequest, options?: RequestOptions) =>
      request('updateWorktreeInputs', { path: { projectId }, body }, options),
    /** A built-in worker's server-kept local-input sources (./worktrees.ts › DeviceInputSources). */
    getDeviceInputSources: (machineId: Id, options?: RequestOptions) =>
      request('getDeviceInputSources', { path: { machineId } }, options),
    /** Sets (replaces) one project's source on a built-in worker; folders the deny-list refuses answer `validation`. */
    setDeviceInputSource: (machineId: Id, projectId: Id, body: SetDeviceInputSourceRequest, options?: RequestOptions) =>
      request('setDeviceInputSource', { path: { machineId, projectId }, body }, options),
    createMachineDevice: (body: CreateMachineDeviceRequest, options?: RequestOptions) =>
      request('createMachineDevice', { body }, options),
    updateMachineDevice: (deviceId: Id, body: UpdateMachineDeviceRequest, options?: RequestOptions) =>
      request('updateMachineDevice', { path: { deviceId }, body }, options),
    deleteMachineDevice: (deviceId: Id, options?: RequestOptions) =>
      request('deleteMachineDevice', { path: { deviceId } }, options),
    addMachineDeviceRoute: (deviceId: Id, body: AddMachineDeviceRouteRequest, options?: RequestOptions) =>
      request('addMachineDeviceRoute', { path: { deviceId }, body }, options),
    removeMachineDeviceRoute: (deviceId: Id, machineId: Id, options?: RequestOptions) =>
      request('removeMachineDeviceRoute', { path: { deviceId, machineId } }, options),
    measureMachineDevice: (deviceId: Id, body: MeasureMachineDeviceRequest, options?: RequestOptions) =>
      request('measureMachineDevice', { path: { deviceId }, body }, options),
    /** Who the machine is assigned to (this app's admins only). */
    listMachineHolders: (machineId: Id, options?: RequestOptions) =>
      request('listMachineHolders', { path: { machineId } }, options),
    /** Assigns the machine to a person by hand (admins only; an unknown person or machine is `not_found`). */
    assignMachine: (machineId: Id, body: AssignMachineRequest, options?: RequestOptions) =>
      request('assignMachine', { path: { machineId }, body }, options),
    /** Takes a person's assignment away (admins only); their leases above what is left end at once. */
    unassignMachine: (machineId: Id, userId: Id, options?: RequestOptions) =>
      request('unassignMachine', { path: { machineId, userId } }, options),
    /** The machines assigned to a person (admins only). */
    listPersonMachines: (userId: Id, options?: RequestOptions) =>
      request('listPersonMachines', { path: { userId } }, options),
    // @gen:client
  }),
});
