/**
 * The user's call (capability `media.calls`), outside React: one per app (per AppServices), so the ringing card,
 * the full call, the minimised dock and the chat's Call buttons share it, whichever tab is open. An external store
 * (useSyncExternalStore) over the call API, the realtime `call.*` events and a CallTransport (./transport.ts: the
 * media server in http mode, local loopback in the mock).
 *
 *  - start: asks for the microphone (and the camera for video) from the user's press, then calls; `outgoing` until
 *    someone answers. accept / decline answer a `call.ringing`; leave ends the user's part.
 *  - mute / camera act on the local tracks at once and tell the server; screen sharing asks the platform for a
 *    screen and stops by itself when the user ends it in the browser's own control.
 *  - who speaks: the server's active speakers (`call.speaking`) for the others, a level meter for the user.
 */
import type { ApiErrorCode, ApiEvent, Call, CallMedia, Id } from '../../../api/contract/index.ts';
import type { ApiClient } from '../../../api/index.ts';
import type { AppServices } from '../../../app/services.ts';
import { localPersonId } from '../../../app/shell/account/local-person.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import type { MediaLevelMeter, PlatformMedia } from '../../../platform/index.ts';
import { createLoopbackTransport, createSfuTransport, type CallTransport, type RemoteMedia } from './transport.ts';

export type CallPhase = 'idle' | 'incoming' | 'outgoing' | 'active';
export type CallNotice = 'refused' | 'screenRefused' | 'failed' | 'busy';

export interface CallSnapshot {
  readonly call: Call | null;
  readonly phase: CallPhase;
  readonly minimized: boolean;
  readonly local: MediaStream | null;
  readonly screen: MediaStream | null;
  readonly remote: ReadonlyMap<Id, RemoteMedia>;
  readonly speaking: ReadonlySet<Id>;
  readonly selfSpeaking: boolean;
  readonly muted: boolean;
  readonly camera: boolean;
  readonly self: Id | null;
  readonly notice: CallNotice | null;
  readonly failure: ApiErrorCode | null;
  /** The last call that ended, and how (for a one-time message). */
  readonly ended: Call | null;
}

const IDLE: CallSnapshot = {
  call: null,
  phase: 'idle',
  minimized: false,
  local: null,
  screen: null,
  remote: new Map(),
  speaking: new Set(),
  selfSpeaking: false,
  muted: false,
  camera: false,
  self: null,
  notice: null,
  failure: null,
  ended: null,
};

/** How often the user's own level is read for their speaking ring, and the level that counts as speaking. */
const SELF_METER_MS = 250;
const SELF_SPEAKING_LEVEL = 0.12;

export interface CallControllerDeps {
  readonly api: ApiClient;
  readonly media: PlatformMedia;
  /** The user's person id (the profile). */
  readonly self: () => Promise<Id | null>;
  readonly transport?: 'sfu' | 'loopback';
}

export class CallController {
  readonly #api: ApiClient;
  readonly #media: PlatformMedia;
  readonly #self: () => Promise<Id | null>;
  readonly #transportKind: 'sfu' | 'loopback';
  readonly #listeners = new Set<() => void>();
  #snapshot: CallSnapshot = IDLE;
  #transport: CallTransport | null = null;
  #meter: MediaLevelMeter | null = null;
  #meterTimer: ReturnType<typeof setInterval> | null = null;
  #unsubscribe: (() => void) | null = null;
  #listening = 0;
  /**
   * Updates of a call this client does not hold yet, by id: the answer to `startCall` can arrive after the first
   * update about the call it made (the others answering), which then applies once the call is held.
   */
  readonly #early = new Map<Id, Call>();

  constructor(deps: CallControllerDeps) {
    this.#api = deps.api;
    this.#media = deps.media;
    this.#self = deps.self;
    this.#transportKind = deps.transport ?? (__API_MODE__ === 'mock' ? 'loopback' : 'sfu');
  }

  // ── the store ─────────────────────────────────────────────────────────────────────────────────────

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): CallSnapshot => this.#snapshot;

  #set(change: Partial<CallSnapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...change };
    for (const listener of [...this.#listeners]) listener();
  }

  /**
   * Hears the server's call events (incoming calls ring from then on) while anyone listens: the call layer, and the
   * open conversation (so a call that rings before the layer has loaded is not missed). Returns the stop.
   */
  listen(): () => void {
    this.#listening += 1;
    this.#unsubscribe ??= this.#api.subscribe(this.#onEvent);
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.#listening -= 1;
      if (this.#listening > 0) return;
      this.#unsubscribe?.();
      this.#unsubscribe = null;
    };
  }

  /** Whether the platform can share a screen (`getDisplayMedia`). */
  get canShareScreen(): boolean {
    return this.#media.getDisplayMedia !== undefined;
  }

  // ── calling ───────────────────────────────────────────────────────────────────────────────────────

  async start(conversationId: Id, media: CallMedia): Promise<void> {
    if (this.#snapshot.phase !== 'idle') {
      this.#set({ notice: 'busy' });
      return;
    }
    this.#unsubscribe ??= this.#api.subscribe(this.#onEvent);
    const local = await this.#capture(media === 'video');
    if (local === null) return;
    try {
      const call = await this.#api.startCall(conversationId, { media });
      // An update that came first wins over the answer (it is newer).
      const latest = this.#early.get(call.id) ?? call;
      this.#early.clear();
      this.#set({
        call: latest,
        phase: latest.state === 'active' ? 'active' : 'outgoing',
        self: call.callerId,
        minimized: false,
        ended: null,
        failure: null,
      });
      this.#connect(latest, local, call.callerId);
    } catch (error) {
      this.#release();
      this.#set({ notice: 'failed', failure: toApiErrorBody(error).code });
    }
  }

  async accept(camera: boolean): Promise<void> {
    const ringing = this.#snapshot.call;
    if (this.#snapshot.phase !== 'incoming' || ringing === null) return;
    const local = await this.#capture(ringing.media === 'video' && camera);
    if (local === null) return;
    try {
      const call = await this.#api.answerCall(ringing.id, { camera: local.getVideoTracks().length > 0 });
      const self = (await this.#self()) ?? null;
      this.#set({ call, phase: 'active', self, minimized: false });
      if (self !== null) this.#connect(call, local, self);
    } catch (error) {
      this.#release();
      this.#set({ ...IDLE, notice: 'failed', failure: toApiErrorBody(error).code });
    }
  }

  async decline(): Promise<void> {
    const ringing = this.#snapshot.call;
    if (ringing === null) return;
    this.#set({ ...IDLE });
    await this.#api.declineCall(ringing.id).catch(() => undefined);
  }

  async leave(): Promise<void> {
    const call = this.#snapshot.call;
    this.#release();
    this.#set({ ...IDLE, ended: call });
    if (call !== null) await this.#api.leaveCall(call.id).catch(() => undefined);
  }

  minimize(): void {
    if (this.#snapshot.phase === 'outgoing' || this.#snapshot.phase === 'active') this.#set({ minimized: true });
  }

  expand(): void {
    this.#set({ minimized: false });
  }

  dismissNotice(): void {
    this.#set({ notice: null, failure: null });
  }

  // ── media ─────────────────────────────────────────────────────────────────────────────────────────

  toggleMute(): void {
    const muted = !this.#snapshot.muted;
    for (const track of this.#snapshot.local?.getAudioTracks() ?? []) track.enabled = !muted;
    this.#set({ muted });
    this.#tellMedia({ muted });
  }

  toggleCamera(): void {
    const camera = !this.#snapshot.camera;
    for (const track of this.#snapshot.local?.getVideoTracks() ?? []) track.enabled = camera;
    this.#set({ camera });
    this.#tellMedia({ camera });
  }

  async toggleScreen(): Promise<void> {
    if (this.#snapshot.screen !== null) {
      this.#stopScreen();
      return;
    }
    const pick = this.#media.getDisplayMedia;
    if (pick === undefined) return;
    let screen: MediaStream;
    try {
      screen = await pick();
    } catch {
      this.#set({ notice: 'screenRefused' });
      return;
    }
    // The browser's own "Stop sharing" ends the track: stop with it.
    for (const track of screen.getVideoTracks()) {
      track.addEventListener('ended', () => {
        if (this.#snapshot.screen === screen) this.#stopScreen();
      });
    }
    this.#transport?.setScreen(screen);
    this.#set({ screen });
    this.#tellMedia({ screen: true });
  }

  #stopScreen(): void {
    for (const track of this.#snapshot.screen?.getTracks() ?? []) track.stop();
    this.#transport?.setScreen(null);
    this.#set({ screen: null });
    this.#tellMedia({ screen: false });
  }

  #tellMedia(patch: { readonly muted?: boolean; readonly camera?: boolean; readonly screen?: boolean }): void {
    const call = this.#snapshot.call;
    if (call === null) return;
    void this.#api.updateCallMedia(call.id, patch).catch(() => undefined);
  }

  /** The microphone (and camera): null when refused or missing (the notice says so). */
  async #capture(video: boolean): Promise<MediaStream | null> {
    try {
      const local = await this.#media.getUserMedia({ audio: true, video });
      this.#set({ local, camera: video, muted: false, notice: null });
      return local;
    } catch {
      this.#set({ notice: 'refused' });
      return null;
    }
  }

  #connect(call: Call, local: MediaStream, self: Id): void {
    const events = {
      onRemote: (remote: ReadonlyMap<Id, RemoteMedia>) => {
        this.#set({ remote });
      },
      onFailed: () => {
        void this.leave();
        this.#set({ notice: 'failed' });
      },
    };
    const transport =
      this.#transportKind === 'loopback'
        ? createLoopbackTransport(this.#media, events)
        : createSfuTransport(
            this.#media,
            (callId, signal) => {
              this.#api.sendRealtime({ type: 'call.signal', callId, signal });
            },
            events,
          );
    this.#transport = transport;
    transport.connect(call, local, self);
    this.#meter = this.#media.meter(local);
    this.#meterTimer = setInterval(() => {
      const speaking = !this.#snapshot.muted && (this.#meter?.level() ?? 0) > SELF_SPEAKING_LEVEL;
      if (speaking !== this.#snapshot.selfSpeaking) this.#set({ selfSpeaking: speaking });
    }, SELF_METER_MS);
  }

  #release(): void {
    // The call held a subscription of its own: let it go when nobody else listens.
    if (this.#listening === 0) {
      this.#unsubscribe?.();
      this.#unsubscribe = null;
    }
    this.#transport?.close();
    this.#transport = null;
    if (this.#meterTimer !== null) clearInterval(this.#meterTimer);
    this.#meterTimer = null;
    this.#meter?.close();
    this.#meter = null;
    for (const track of this.#snapshot.local?.getTracks() ?? []) track.stop();
    for (const track of this.#snapshot.screen?.getTracks() ?? []) track.stop();
  }

  // ── what the server says ──────────────────────────────────────────────────────────────────────────

  readonly #onEvent = (event: ApiEvent): void => {
    const current = this.#snapshot.call;
    switch (event.type) {
      case 'call.ringing':
        // Busy: a second call rings unheard (the server records it as missed).
        if (this.#snapshot.phase === 'idle') this.#set({ ...IDLE, call: event.call, phase: 'incoming' });
        return;
      case 'call.updated': {
        if (current?.id !== event.call.id) {
          if (this.#snapshot.phase === 'idle') this.#early.set(event.call.id, event.call);
          return;
        }
        const answered = this.#snapshot.phase === 'outgoing' && event.call.state === 'active';
        this.#set({ call: event.call, ...(answered ? { phase: 'active' as const } : {}) });
        this.#transport?.update(event.call);
        return;
      }
      case 'call.ended':
        if (current?.id !== event.call.id) return;
        this.#release();
        this.#set({ ...IDLE, ended: event.call });
        return;
      case 'call.signal':
        if (current?.id === event.callId) this.#transport?.signal(event.signal);
        return;
      case 'call.speaking':
        if (current?.id === event.callId) this.#set({ speaking: new Set(event.personIds) });
        return;
      case 'call.error':
        if (current?.id !== event.callId) return;
        this.#release();
        this.#set({ ...IDLE, notice: 'failed', failure: event.error.code });
        return;
      default:
        return;
    }
  };
}

const controllers = new WeakMap<AppServices, CallController>();

/** The app's call controller (null where the platform has no media capture or peer connections). */
export function getCallController(services: AppServices): CallController | null {
  const media = services.platform.media;
  if (media === undefined) return null;
  let controller = controllers.get(services);
  if (controller === undefined) {
    const { api, queryClient } = services;
    controller = new CallController({
      api,
      media,
      self: () => localPersonId(api, queryClient),
    });
    controllers.set(services, controller);
  }
  return controller;
}
