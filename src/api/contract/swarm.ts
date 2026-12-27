/**
 * The LAN swarm (ledger L.23; server/features/swarm, docs/architecture/lan-swarm.md): other copies of the app on the
 * person's own network, found on the interface the LAN page uses (never a Docker, WSL or VM bridge), paired once and
 * then working together. One instance's sessions lease another's machine: the other instance serves them as a
 * worker through its own worker gateway, under ITS ceiling for that peer (sandbox by default, direct when set).
 *
 * Pairing, the way the person does it:
 *  1. On the computer to be used (B), make a code: Settings › Workers › Instances on this network › Make a code.
 *  2. On the app that will use it (A), pick B in the same list and type the code.
 * The code carries a short tag of B's certificate, so A checks it is talking to the B the code came from before the
 * code leaves A. After that A holds a device key (Ed25519) that B knows, and pins B's certificate.
 *
 * Each instance keeps its own data: what crosses is leases, tool calls and session events.
 */
import type { IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { ControlWarning, MachineAccessLevel, MachineEntry, WorkerGateway } from './machines.ts';

/** This copy of the app as the swarm knows it. */
export interface SwarmSelf {
  readonly instanceId: string;
  readonly name: string;
}

/** The interface the swarm runs on: the LAN page's (the person's pick, or the one physical card). */
export interface SwarmInterfaceSummary {
  readonly name: string;
  readonly address: string;
  /** `a.b.c.d/prefix`. */
  readonly network: string;
}

export type SwarmProblem = 'no-network' | 'not-local';

/** Why a link to another instance is not up now. */
export type SwarmLinkProblem = 'unreachable' | 'refused' | 'not-accepting' | 'revoked';

/** Another instance seen on the network (its beacon), or one this app is linked to. */
export interface SwarmInstance {
  readonly instanceId: string;
  readonly name: string;
  /** Where its worker gateway listens (`https://<address>:<port>`), null while it accepts no peers. */
  readonly url: string | null;
  /** The certificate it presents (`AB:CD:…`), pinned at pairing. */
  readonly fingerprint: string | null;
  /** Its "Accept workers" switch. */
  readonly accepting: boolean;
  /** When its last beacon arrived; null when it is linked but not heard from since this app started. */
  readonly lastSeenAt: IsoTimestamp | null;
  /** This app may use it (paired): its machine here, and whether that link is up. */
  readonly linked: boolean;
  readonly machineId: string | null;
  readonly online: boolean;
  readonly problem: SwarmLinkProblem | null;
}

/** An instance allowed to use THIS machine, and how far. */
export interface SwarmPeer {
  readonly peerId: string;
  readonly instanceId: string;
  readonly name: string;
  /** This machine's ceiling for it: sandbox by default; direct lets its sessions run as you, here. */
  readonly ceiling: MachineAccessLevel;
  readonly pairedAt: IsoTimestamp;
  readonly lastSeenAt: IsoTimestamp | null;
  readonly online: boolean;
}

/** A change a paired instance asked of THIS box over the swarm, and what this box did about it. */
export interface SwarmRemoteChange {
  readonly id: string;
  /** The instance that asked (its name here, and its instance id). */
  readonly from: string;
  readonly instanceId: string;
  readonly kind: SwarmRemoteChangeKind;
  /** The machine whose ceiling it was (its name then); null for Accept workers. */
  readonly machine: string | null;
  /** The ceiling asked for, or `on` / `off`. */
  readonly value: string;
  readonly outcome: 'applied' | 'refused';
  /** Why it was refused (the switch is off, an unknown machine, …); null when applied. */
  readonly reason: string | null;
  readonly at: IsoTimestamp;
}

export type SwarmRemoteChangeKind = 'ceiling' | 'accept-workers';

/**
 * Whether the instances paired with this box may change it over the swarm (its machines' ceilings, Accept workers).
 * Off by default: this box's own rule, never the asking instance's. Every change asked is kept and shown here.
 */
export interface SwarmRemoteChanges {
  readonly allowed: boolean;
  /** The latest changes asked of this box, newest first. */
  readonly recent: readonly SwarmRemoteChange[];
}

export interface SwarmStatus {
  readonly self: SwarmSelf;
  readonly interface: SwarmInterfaceSummary | null;
  readonly problem: SwarmProblem | null;
  /** Other instances: the ones on the network now and the ones this app is linked to. */
  readonly instances: readonly SwarmInstance[];
  /** Instances allowed to use this machine. */
  readonly peers: readonly SwarmPeer[];
  /** Whether those instances may change this box over the swarm, and what they asked. */
  readonly remoteChanges: SwarmRemoteChanges;
  /** `no-password`: the LAN page is open with no password, so anyone on the network can pair (allowed). */
  readonly warnings: readonly ControlWarning[];
}

/** A one-time code for another instance to pair with this one (10 minutes, one use), shown once. */
export interface SwarmPairingCode {
  /** `XXXX-XXXX-TTTT`: the code, then a tag of this machine's certificate. */
  readonly code: string;
  readonly expiresAt: IsoTimestamp;
  readonly warnings?: readonly ControlWarning[];
}

export interface JoinSwarmInstanceRequest {
  readonly instanceId: string;
  /** The code the other instance showed. */
  readonly code: string;
}

export interface UpdateSwarmPeerRequest {
  readonly ceiling: MachineAccessLevel;
}

export interface UpdateSwarmSettingsRequest {
  /** Let the instances paired with this box change it over the swarm (off by default). */
  readonly allowRemoteChanges: boolean;
}

/**
 * A change to a linked box, made over the swarm: one of its machines' ceilings, or its Accept workers switch. The box
 * applies it only when its own "allow changes from paired instances" is on, and keeps a record of it either way.
 */
export type SwarmRemoteChangeRequest =
  | { readonly kind: 'ceiling'; readonly machineId: string; readonly ceiling: MachineAccessLevel }
  | { readonly kind: 'accept-workers'; readonly acceptWorkers: boolean };

/** The web page of a linked instance's box, as `cuck serve status` shows it there. */
export interface SwarmRemoteLan {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly passwordSet: boolean;
  readonly url: string | null;
}

/**
 * What a linked instance (a `cuck serve` box, or another app) says it is doing, read once over the swarm with this
 * app's device key for it: its web page, its worker gateway and its machines. A read only: a change is made on the box
 * itself (`cuck serve` subcommands over SSH, or its LAN page), or over the swarm when the box allows it
 * (`changeSwarmRemote`). Refused when its ceiling for this app is none.
 */
export interface SwarmRemoteStatus {
  readonly instanceId: string;
  readonly name: string;
  readonly lan: SwarmRemoteLan | null;
  readonly gateway: WorkerGateway;
  readonly machines: readonly MachineEntry[];
}

/** Another instance connected over the coordination channel now (rooms and work reach it). */
export interface SwarmConnectedInstance {
  readonly instanceId: string;
  readonly name: string;
  /** This app uses it (paired), so its sessions may lease its engines, as far as its ceiling for this app allows. */
  readonly lendsEngines: boolean;
}

/** A post in another instance's app room, as it reached this app (always untrusted: the room only informs). */
export interface SwarmRoomPost {
  readonly id: string;
  readonly instanceId: string;
  readonly instanceName: string;
  readonly kind: string;
  /** Who wrote it there (`coder @ Studio box`, or its person). */
  readonly from: string;
  readonly author: 'person' | 'agent' | 'system';
  readonly text: string;
  readonly resource: { readonly kind: string; readonly name: string } | null;
  readonly at: IsoTimestamp;
}

/** The app rooms of the instances connected now, read from each of them (this app's own is the project room view). */
export interface SwarmRoomView {
  readonly connected: readonly SwarmConnectedInstance[];
  readonly posts: readonly SwarmRoomPost[];
}

export type SwarmWorkState = 'queued' | 'claimed' | 'done';

/** Work posted on one instance for any session in the swarm. */
export interface SwarmWorkItem {
  readonly id: string;
  /** The instance whose queue holds it. */
  readonly instanceId: string;
  readonly title: string;
  readonly detail: string;
  readonly postedBy: string;
  readonly postedFrom: string;
  readonly state: SwarmWorkState;
  /** `<instanceId>/<sessionId>` of whoever holds it, and their name; null while queued. */
  readonly holder: string | null;
  readonly holderName: string | null;
  readonly leaseExpiresAt: IsoTimestamp | null;
  /** How many times it was taken (a claim whose lease ran out can be taken again). */
  readonly claims: number;
  readonly result: string | null;
  readonly createdAt: IsoTimestamp;
}

/** The open work of this app's queue and every connected instance's. */
export interface SwarmWorkView {
  readonly self: SwarmSelf;
  readonly connected: readonly SwarmConnectedInstance[];
  readonly items: readonly SwarmWorkItem[];
}

export interface PostSwarmWorkRequest {
  readonly title: string;
  readonly detail?: string;
}

/** Which instance's queue the item is in (this app's own instance id, or a connected one's). */
export interface SwarmWorkActionRequest {
  readonly instanceId: string;
}

export interface CompleteSwarmWorkRequest {
  readonly instanceId: string;
  /** What was done. */
  readonly result: string;
}

export const swarmApi = defineApi({
  endpoints: {
    getSwarm: endpoint.get('/v1/swarm').returns<SwarmStatus>(),
    createSwarmPairingCode: endpoint.post('/v1/swarm/pairing-codes').returns<SwarmPairingCode>(),
    joinSwarmInstance: endpoint.post('/v1/swarm/links').body<JoinSwarmInstanceRequest>().returns<SwarmStatus>(),
    removeSwarmLink: endpoint.delete('/v1/swarm/links/:instanceId').returns<SwarmStatus>(),
    updateSwarmPeer: endpoint.patch('/v1/swarm/peers/:peerId').body<UpdateSwarmPeerRequest>().returns<SwarmStatus>(),
    removeSwarmPeer: endpoint.delete('/v1/swarm/peers/:peerId').returns<SwarmStatus>(),
    getSwarmRemote: endpoint.get('/v1/swarm/links/:instanceId/remote').returns<SwarmRemoteStatus>(),
    changeSwarmRemote: endpoint
      .post('/v1/swarm/links/:instanceId/remote/changes')
      .body<SwarmRemoteChangeRequest>()
      .returns<SwarmRemoteStatus>(),
    updateSwarmSettings: endpoint.patch('/v1/swarm/settings').body<UpdateSwarmSettingsRequest>().returns<SwarmStatus>(),
    getSwarmRoom: endpoint.get('/v1/swarm/room').returns<SwarmRoomView>(),
    listSwarmWork: endpoint.get('/v1/swarm/work').returns<SwarmWorkView>(),
    postSwarmWork: endpoint.post('/v1/swarm/work').body<PostSwarmWorkRequest>().returns<SwarmWorkItem>(),
    claimSwarmWork: endpoint
      .post('/v1/swarm/work/:itemId/claim')
      .body<SwarmWorkActionRequest>()
      .returns<SwarmWorkItem>(),
    completeSwarmWork: endpoint
      .post('/v1/swarm/work/:itemId/done')
      .body<CompleteSwarmWorkRequest>()
      .returns<SwarmWorkItem>(),
    releaseSwarmWork: endpoint
      .post('/v1/swarm/work/:itemId/release')
      .body<SwarmWorkActionRequest>()
      .returns<SwarmWorkItem>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    getSwarm: (options?: RequestOptions) => request('getSwarm', {}, options),
    createSwarmPairingCode: (options?: RequestOptions) => request('createSwarmPairingCode', {}, options),
    joinSwarmInstance: (body: JoinSwarmInstanceRequest, options?: RequestOptions) =>
      request('joinSwarmInstance', { body }, options),
    removeSwarmLink: (instanceId: string, options?: RequestOptions) =>
      request('removeSwarmLink', { path: { instanceId } }, options),
    updateSwarmPeer: (peerId: string, body: UpdateSwarmPeerRequest, options?: RequestOptions) =>
      request('updateSwarmPeer', { path: { peerId }, body }, options),
    removeSwarmPeer: (peerId: string, options?: RequestOptions) =>
      request('removeSwarmPeer', { path: { peerId } }, options),
    getSwarmRemote: (instanceId: string, options?: RequestOptions) =>
      request('getSwarmRemote', { path: { instanceId } }, options),
    changeSwarmRemote: (instanceId: string, body: SwarmRemoteChangeRequest, options?: RequestOptions) =>
      request('changeSwarmRemote', { path: { instanceId }, body }, options),
    updateSwarmSettings: (body: UpdateSwarmSettingsRequest, options?: RequestOptions) =>
      request('updateSwarmSettings', { body }, options),
    getSwarmRoom: (options?: RequestOptions) => request('getSwarmRoom', {}, options),
    listSwarmWork: (options?: RequestOptions) => request('listSwarmWork', {}, options),
    postSwarmWork: (body: PostSwarmWorkRequest, options?: RequestOptions) =>
      request('postSwarmWork', { body }, options),
    claimSwarmWork: (itemId: string, body: SwarmWorkActionRequest, options?: RequestOptions) =>
      request('claimSwarmWork', { path: { itemId }, body }, options),
    completeSwarmWork: (itemId: string, body: CompleteSwarmWorkRequest, options?: RequestOptions) =>
      request('completeSwarmWork', { path: { itemId }, body }, options),
    releaseSwarmWork: (itemId: string, body: SwarmWorkActionRequest, options?: RequestOptions) =>
      request('releaseSwarmWork', { path: { itemId }, body }, options),
    // @gen:client
  }),
});
