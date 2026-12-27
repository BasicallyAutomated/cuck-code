/**
 * The app link's rules as one replaceable table (like hub-link's): the code calls `appLinkSeams.<rule>` and never
 * inlines it, so verify-app-link can weaken ONE rule (a mutant) and prove its test catches it. Production never
 * changes them; `resetAppLinkSeams()` puts the real ones back.
 */
import type { AppLinkCapability } from '../../../packages/sdk/src/hub/app-link/wire.ts';
import { backoffMs } from '../../core/link/connector.ts';

export interface AppLinkSeams {
  /** The transport to the hub (a test may route it). */
  fetch: typeof fetch;
  /** Whether a project the person hid is left out of what the hub may reach (always). */
  honourHidden(): boolean;
  /** How long to wait before reconnecting after `failures` failures in a row. */
  reconnectDelayMs: (failures: number) => number;
  /** How many heartbeat intervals of silence end a stream as dead. */
  silentHeartbeats(): number;
  /** The longest silence a stream may have before it is ended, whatever the hub's heartbeat (a hub may say 45 s+). */
  silentCapMs(): number;
  /** 2.1: whether the remote ops answer at all (false: every one is `unsupported`, the proof's negative control). */
  remoteOps(): boolean;
  /** 2.1: whether the remote refuses a hidden project and leaves hidden ones out of answers (always). */
  guardRemoteHidden(): boolean;
  /** 2.1: whether every answer and event is scrubbed of secret values before it goes up (always). */
  withholdSecrets(): boolean;
  /** 2.1: whether a resubscribe continues after the hub's `after` (always; false replays from the start). */
  resumeAfter(): boolean;
  /**
   * P.18: whether a hub call runs at the mode the hub asked (always: the hub's P.24 gate admitted its person, Q10).
   * False holds it to this machine's own person ceiling (Auto-edit): the proof's mutant.
   */
  hubModes(): boolean;
  /** P.4: whether the hub's requests are answered one at a time (never: ./dispatch.ts; true is the proof's mutant). */
  serialDispatch(): boolean;
  /** P.5: whether the project set is sent again at once when the hub unlinks a job (always; false is the proof's mutant). */
  resendOnUnlink(): boolean;
  /** P.9: whether a project made on this computer sends the project set at once (always; false is the proof's mutant). */
  kickOnCreate(): boolean;
  /** P.5: whether "send to the job's files" needs the project's job link here (always; false is the proof's mutant). */
  requireJobLink(): boolean;
  /** P.5: whether "ask the job's file manager" reaches the hub as `offer: true` (always; false is the proof's mutant). */
  honourOffer(): boolean;
  /** Runs before a request is answered (nothing; the proof makes one call slow, ./dispatch.ts). */
  beforeAnswer(request: unknown): Promise<void>;
  /**
   * Whether a waiting session subscription polls the Code API every 400 ms for new turns (never: it wakes on the
   * turns this process opens and looks again only as a slow store-read backstop, ./events.ts). True is the old
   * behaviour, the proof's mutant (5 requests a second per idle subscription, 2026-11-23).
   */
  pollDiscovery(): boolean;
  /** Whether a turn opened in this process wakes its session's subscriptions at once (always; false is the mutant). */
  wakeOnOpenedTurn(): boolean;
  /** Whether the link's in-process calls count in their own rate-limit bucket, not the browser's (always; mutant). */
  linkRateBucket(): boolean;
  /**
   * Accounts phase 4b: whether `api.call` refuses every link route, `/v1/app-links…` too (always; false: only
   * `/v1/app-link…` as before, the mutant that lets one hub read or unpair another's link).
   */
  guardLinkRoutes(): boolean;
  /**
   * Accounts phase 4b: the capabilities only the PRIMARY link offers (./hosted-ui.ts), whose ops another link's hub
   * is refused (./ops/index.ts, ./ops/hub-workers.ts). None (2026-12-05): every capability is kept per link, so
   * every paired hub gets every capability. A proof may give one back to the primary to show what that refuses.
   */
  primaryOnly(): ReadonlySet<AppLinkCapability>;
  /** Whether subscriptions are capped per topic and in all (always; false is the proof's mutant). */
  capSubscriptions(): boolean;
  /**
   * Whether placing a session subscription reads the store's reply ids before the Code API's list and holds the turns
   * opened meanwhile (always). False is the race the proof's mutant restores: a turn opened between the two reads was
   * taken for history and never relayed.
   */
  placeRaceSafe(): boolean;
  /** Runs between placing's list read and the rest (nothing; the proof opens a turn there, ./events.ts). */
  afterPlacementList(sessionId: string): Promise<void>;
  /** The backstop's wait for a given step (as it is; the proof shortens it to reach the backstop quickly). */
  backstopMs(ms: number): number;
}

/** 2026-11-25: a half-dead stream held a link 2.5 minutes; no stream stays silent longer than this. */
export const SILENT_CAP_MS = 60_000;

/** How long a stream may be silent: `beats` heartbeat intervals, never more than `capMs`. */
export function silenceLimitMs(heartbeatMs: number, beats: number, capMs: number): number {
  return Math.min(heartbeatMs * beats, capMs);
}

/** What only the primary link offers (see `AppLinkSeams.primaryOnly`): nothing. */
const PRIMARY_ONLY: ReadonlySet<AppLinkCapability> = new Set<AppLinkCapability>();

function realSeams(): AppLinkSeams {
  return {
    fetch: (input, init) => fetch(input, init),
    honourHidden: () => true,
    reconnectDelayMs: (failures) => backoffMs(failures),
    silentHeartbeats: () => 2,
    silentCapMs: () => SILENT_CAP_MS,
    remoteOps: () => true,
    guardRemoteHidden: () => true,
    withholdSecrets: () => true,
    resumeAfter: () => true,
    hubModes: () => true,
    serialDispatch: () => false,
    resendOnUnlink: () => true,
    kickOnCreate: () => true,
    requireJobLink: () => true,
    honourOffer: () => true,
    beforeAnswer: () => Promise.resolve(),
    pollDiscovery: () => false,
    wakeOnOpenedTurn: () => true,
    linkRateBucket: () => true,
    guardLinkRoutes: () => true,
    primaryOnly: () => PRIMARY_ONLY,
    capSubscriptions: () => true,
    placeRaceSafe: () => true,
    afterPlacementList: () => Promise.resolve(),
    backstopMs: (ms) => ms,
  };
}

export const appLinkSeams: AppLinkSeams = realSeams();

export function resetAppLinkSeams(): void {
  Object.assign(appLinkSeams, realSeams());
}
