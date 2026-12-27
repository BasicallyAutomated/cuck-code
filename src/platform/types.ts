/**
 * Platform adapter contract. The app never touches Tauri or browser-specific APIs directly — it goes
 * through `getPlatform()` (src/platform/index.ts). The web adapter is the default; the Tauri adapter is
 * dynamically imported only when `__TAURI_BUILD__ && isTauri()`, so web builds contain no Tauri code.
 */
import type { AuditEntry } from '../../packages/tool-host/src/policy/audit.ts';
import type {
  CallEvent,
  HostHello,
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
  ToolResult,
} from '../../packages/tool-host/src/protocol/index.ts';

export type PlatformKind = 'web' | 'tauri';
export type { FormFactor, OsName } from '@cuckcode/ui/internal/lib/platform-types.ts';
import type { FormFactor, OsName } from '@cuckcode/ui/internal/lib/platform-types.ts';
export type ResolvedTheme = 'light' | 'dark';
export type ThemePreference = 'system' | ResolvedTheme;

export interface PlatformStorage {
  /** Synchronous, never throws (private mode / blocked storage → null / no-op). */
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

/** Whether the app may show system notifications: the platform's own permission, or `unsupported` (none at all). */
export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

/** One system (OS) notification. Text is shown as-is: pass catalog text or server data, never markup. */
export interface SystemNotification {
  readonly title: string;
  readonly body?: string;
  /** A later notification with the same tag replaces this one instead of stacking. */
  readonly tag?: string;
}

/**
 * System notifications (the notification center's OS side, capability `notifications.osNotifications`). Asking
 * for permission is always the user's own act (a settings toggle), never something the app does on load.
 */
export interface PlatformNotifications {
  permission(): NotificationPermissionState;
  /** Asks the user. Call it from the user's gesture (Safari ignores a request made after an await). */
  requestPermission(): Promise<NotificationPermissionState>;
  /**
   * Shows one when permission is granted; returns false when it was not shown. Activating it focuses the app and
   * calls `onActivate`.
   */
  show(notification: SystemNotification, onActivate?: () => void): boolean;
}

/** A finished voice recording. */
export interface VoiceRecordingResult {
  readonly blob: Blob;
  /** The container's type essence (`audio/webm`): what the upload declares. */
  readonly mimeType: string;
  readonly durationMs: number;
}

/**
 * One voice recording session (the UI library's VoiceRecorderAdapter has this shape): `start()` asks for the
 * microphone (call it from the user's press) and rejects when refused or missing; `stop()` resolves with the
 * recording; `cancel()` drops it; `level()` is the input level now, 0…1.
 */
export interface PlatformVoiceRecorder {
  start(): Promise<void>;
  stop(): Promise<VoiceRecordingResult>;
  cancel(): void;
  level(): number;
}

/**
 * A live microphone for voice mode (capability `media.voiceMode`): opened once for the conversation, then recorded in
 * SEGMENTS (one per push-to-talk press, or one for a hands-free stretch), each a complete encoded stream from its
 * own header, delivered in small chunks as it records.
 *  - `open()` asks for the microphone (call it from the user's press); it rejects when refused or missing.
 *  - `startSegment(onChunk)` starts a segment; `onChunk` gets each encoded chunk (about a quarter second) in order.
 *  - `endSegment()` ends it and resolves once its last chunk was delivered.
 *  - `level()` is the input level now, 0…1 (the voice activity detector and the visual read it every frame).
 *  - `close()` ends any segment and releases the microphone.
 */
export interface PlatformVoiceStream {
  /** The container and codec of the chunks (`audio/webm;codecs=opus`): what the voice session declares. */
  readonly mimeType: string;
  open(): Promise<void>;
  startSegment(onChunk: (chunk: Blob) => void): void;
  endSegment(): Promise<void>;
  level(): number;
  close(): void;
}

/**
 * Speech played as it arrives (voice mode's spoken replies): 16-bit PCM chunks queued back to back.
 *  - `enqueue(samples, sampleRate)`: mono little-endian PCM16, played after what is queued.
 *  - `pause()` / `resume()`: holds and continues playback (the queue keeps filling meanwhile).
 *  - `flush()`: drops everything queued and playing at once (the user interrupted).
 *  - `level()`: the output level now, 0…1; `playing`: something is queued or sounding.
 *  - `onIdle(listener)`: the queue ran dry (the reply finished playing); returns the unsubscribe.
 *  - `close()`: stops and releases the audio device.
 */
export interface PlatformAudioOutput {
  enqueue(samples: ArrayBuffer, sampleRate: number): void;
  pause(): void;
  resume(): void;
  flush(): void;
  level(): number;
  readonly playing: boolean;
  onIdle(listener: () => void): () => void;
  close(): void;
}

/** A live level meter over a stream's audio (a speaking indicator): `level()` 0…1 now; `close()` releases it. */
export interface MediaLevelMeter {
  level(): number;
  close(): void;
}

/**
 * Cameras, microphones, screens and peer connections for calls (capability `media.calls`). Every capture is asked
 * for from the user's press: the browser or the OS prompts the first time, and a refusal rejects.
 */
export interface PlatformMedia {
  /** The microphone, and the camera when `video` (a refusal or a missing device rejects). */
  getUserMedia(request: { readonly audio: boolean; readonly video: boolean }): Promise<MediaStream>;
  /** A screen, window or tab the user picks; absent where the platform cannot share one (phones). */
  readonly getDisplayMedia?: () => Promise<MediaStream>;
  /** A WebRTC peer connection with the call's ICE (STUN/TURN) servers. */
  createPeerConnection(config: RTCConfiguration): RTCPeerConnection;
  /** A level meter over a stream's audio track (none: always 0). */
  meter(stream: MediaStream): MediaLevelMeter;
}

/** A file the user asked to save (a document's markdown): its name, its type and its contents. */
export interface SaveFileRequest {
  /** File name with its extension (`launch-plan.md`); a native save dialog proposes it. */
  readonly name: string;
  /** MIME type (`text/markdown;charset=utf-8`). */
  readonly type: string;
  readonly data: Blob | string;
}

/** Where an error report came from. */
export type ErrorSource =
  /** An uncaught exception (`window` `error`). */
  | 'uncaught'
  /** A promise rejection nobody handled. */
  | 'unhandledrejection'
  /** A render error a route error boundary caught, or React's root caught. */
  | 'render'
  /** A web worker crashed (the managed workers restart it). */
  | 'worker'
  /** The native shell panicked (desktop: reported on the next start). */
  | 'native';

/** One thing that happened before the error (navigation, an action): scrubbed, content-free. */
export interface Breadcrumb {
  /** ISO-8601. */
  readonly at: string;
  readonly category: 'navigation' | 'action' | 'log';
  readonly message: string;
}

/**
 * An error, ready for a reporting service: scrubbed of personal data (emails, tokens, ids, numbers, URL queries,
 * home folders) by src/app/lifecycle/errors/scrub.ts before it gets here.
 */
export interface ErrorReport {
  readonly source: ErrorSource;
  /** The error class (`TypeError`), or the kind of failure (`WorkerCrash`, `RustPanic`). */
  readonly name: string;
  readonly message: string;
  /** Scrubbed, at most a few dozen frames; null when there is none. */
  readonly stack: string | null;
  /** The app could not go on (an app-level boundary, a panic); false for errors the app survived. */
  readonly fatal: boolean;
  /** Oldest first. */
  readonly breadcrumbs: readonly Breadcrumb[];
  readonly context: {
    readonly appVersion: string;
    readonly platform: PlatformKind;
    readonly os: OsName;
    /** The page's id (`chat`), never its URL. */
    readonly route: string | null;
  };
  /** ISO-8601. */
  readonly at: string;
}

/** A desktop app's release channel: `stable` for everyone, `beta` for people who want what's next first. */
export type UpdateChannel = 'stable' | 'beta';

/** A newer release the update feed announced (signed; not yet downloaded). */
export interface AvailableUpdate {
  readonly version: string;
  readonly currentVersion: string;
  /** When it was published (RFC 3339), if the feed says. */
  readonly date: string | null;
  /** Its release notes (plain text from the feed), if any. */
  readonly notes: string | null;
}

/** Download progress: `started` (total bytes when known), then `progress` per chunk, then `finished`. */
export type UpdateDownloadEvent =
  | { readonly kind: 'started'; readonly totalBytes: number | null }
  | { readonly kind: 'progress'; readonly chunkBytes: number }
  | { readonly kind: 'finished' };

/**
 * Why an update step failed: `not-configured` (this build has no update key or feed), `nothing-pending` (download
 * or install out of order), `failed` (network, feed, signature or installer). Rejections carry it as the Error's
 * message; nothing else (no URLs, no paths).
 */
export type UpdateErrorCode = 'not-configured' | 'nothing-pending' | 'failed';

/**
 * Updates of the installed desktop app (capability `lifecycle.autoUpdate`; docs/recipes/ship-desktop-updates.md).
 * Each step is the user's or the app's explicit call: check → download (signature verified) → install → restart.
 */
/** Links handed to the running app by the OS (see `Platform.deepLinks`). */
export interface PlatformDeepLinks {
  /**
   * Calls `listener` with every link (a raw URL string, unchecked: the app's router decides), the ones that started
   * the app first. Returns the unsubscribe function.
   */
  subscribe(listener: (url: string) => void): () => void;
}

export interface PlatformUpdates {
  /** Asks the channel's feed; null when this is the latest. */
  check(channel: UpdateChannel): Promise<AvailableUpdate | null>;
  /** Downloads the update the last check found and verifies its signature. */
  download(onEvent: (event: UpdateDownloadEvent) => void): Promise<void>;
  /** Installs the downloaded update (Windows: the installer takes over and the app exits). */
  install(): Promise<void>;
  /** Restarts into the installed version. */
  restart(): Promise<void>;
}

/**
 * Desktop local mode (capability `code.localMode`; src-tauri/src/local_mode.rs): the coding agent's tools run on a
 * folder on this machine, through the desktop app's Rust tool host (tool-host protocol v1). The folder comes from
 * the native picker, never from a path the app names; the grant is remembered per project and revocable.
 */
/** The permission modes local mode offers (never `bypass`, and not `auto` until the runtime's reviewer runs there). */
export type LocalPermissionMode = Exclude<PermissionMode, 'bypass' | 'auto'>;

/** A granted folder's local settings (kept on this device; the server never sees them). */
export interface LocalFolderSettings {
  readonly mode: LocalPermissionMode;
  /** What `test.run` runs when the agent names no command; null: the agent must name one. */
  readonly testCommand: string | null;
  /** Commits run the repository's hooks (default false: hooks are code from the repository). */
  readonly runGitHooks: boolean;
}

/** A project's granted folder. */
export interface LocalFolder {
  readonly projectId: string;
  /** The folder's own name. */
  readonly name: string;
  /** Its full path, to show (never logged). */
  readonly path: string;
  /** Milliseconds since the epoch. */
  readonly grantedAt: number;
  readonly settings: LocalFolderSettings;
  /** False when the folder is gone (moved, deleted, unmounted): grant it again. */
  readonly available: boolean;
}

/**
 * Why a local-mode step failed (the rejection's Error message): `not-enabled` (the switch is off in this build),
 * `no-grant`, `folder-missing`, `too-broad` (a filesystem root or the home folder), `no-session`, `invalid`,
 * `failed`.
 */
export type LocalModeErrorCode =
  'not-enabled' | 'no-grant' | 'folder-missing' | 'too-broad' | 'no-session' | 'invalid' | 'failed';

/** What a local session pushes: a permission request for the user, terminal output and exit. */
export type LocalSessionEvent =
  | { readonly kind: 'permission'; readonly request: PermissionRequest }
  | { readonly kind: 'pty.output'; readonly ptyId: string; readonly data: string }
  | { readonly kind: 'pty.exit'; readonly ptyId: string; readonly exitCode: number | null };

/** One tool call (a `tool.request`'s call). */
export interface LocalToolCall {
  readonly id: string;
  readonly tool: string;
  readonly input: unknown;
  readonly timeoutMs?: number;
}

/** A tool host on a granted folder, for one agent session. */
export interface LocalToolSession {
  /** The host's hello: protocol, tools, limits, permission mode. */
  readonly hello: Omit<HostHello, 'type'>;
  /** Runs one call; never rejects for a tool failure (that is an `ok: false` result). Aborting cancels it. */
  call(
    call: LocalToolCall,
    options?: { readonly signal?: AbortSignal; readonly onEvent?: (event: CallEvent) => void },
  ): Promise<ToolResult>;
  /** Answers a `permission` event. */
  answer(requestId: string, decision: PermissionDecision): Promise<void>;
  /** Switches the permission mode for this session. */
  setMode(mode: LocalPermissionMode): Promise<void>;
  /** This session's audit log (one entry per decided call: tool, target, mode, decision, outcome). */
  audit(): Promise<readonly AuditEntry[]>;
  close(): Promise<void>;
}

/** Desktop local mode. Rejections carry a `LocalModeErrorCode` as the Error's message. */
export interface PlatformLocalTools {
  /** The granted folders, one per project. */
  folders(): Promise<readonly LocalFolder[]>;
  /**
   * Opens the native folder picker (titled `title`) and grants the chosen folder to the project; null when the user
   * closed the picker. Call it from the user's press.
   */
  grant(projectId: string, title: string): Promise<LocalFolder | null>;
  /** Forgets the project's folder and closes its sessions. */
  revoke(projectId: string): Promise<void>;
  configure(projectId: string, settings: LocalFolderSettings): Promise<LocalFolder>;
  /** A tool host on the project's folder; `onEvent` gets its permission requests and terminal output. */
  open(projectId: string, onEvent: (event: LocalSessionEvent) => void): Promise<LocalToolSession>;
}

/** Where the desktop app's local-mode engine listens, and the bearer token for it (held in memory only). */
export interface LocalEngineEndpoint {
  /** `http://127.0.0.1:<port>`. */
  readonly baseUrl: string;
  /** Sent as `Authorization: Bearer <token>`; never put in a URL or stored. */
  readonly token: string;
  /**
   * The window's press key (src/api/worker/local-engine.ts `PERSON_PRESS_HEADER`): sent with every request, so a
   * press on a hub card is the person's. Absent when the engine is another launcher's (only its own app hears it).
   */
  readonly press?: string;
}

/** Desktop local mode's engine (src-tauri/src/engine.rs). Rejections carry `not-enabled`, `engine-missing` or `engine-unavailable`. */
export interface PlatformLocalEngine {
  /** Waits for the engine to be ready (starting it if the app has not yet) and says where it listens. */
  endpoint(): Promise<LocalEngineEndpoint>;
  /** The page served on the person's own network (A1.20): read it, or change it. Rejects with `lan-<status>`. */
  lan(patch?: LanPatch): Promise<LanStatus>;
  /** Where the window works: this computer's engine, or a server running this app (src-tauri/src/remote.rs). Desktop only. */
  readonly server?: PlatformRemoteServer;
}

/** What the relay to a server last saw (src-tauri/src/remote.rs `RemoteState`). */
export type RemoteServerState = 'connecting' | 'ready' | 'signed-out' | 'pin-mismatch' | 'unreachable';

/** Which one the window works on: this computer, or a server with its pinned certificate and how it is going. */
export type RemoteServerStatus =
  | { readonly mode: 'local' }
  | {
      readonly mode: 'server';
      /** `https://host:port`. */
      readonly url: string;
      /** SHA-256 of the pinned certificate, 64 lowercase hex. */
      readonly fingerprint: string;
      readonly state: RemoteServerState;
    };

/** A server's address as it will be stored, and the certificate it presents (nothing was sent to it). */
export interface RemoteServerProbe {
  readonly url: string;
  readonly fingerprint: string;
}

/** Why a server command failed (src-tauri/src/remote.rs `RemoteError`): the message of the rejection's Error. */
export type RemoteServerError =
  | 'not-enabled'
  | 'invalid-address'
  | 'plain-http'
  | 'invalid-fingerprint'
  | 'unreachable'
  | 'not-tls'
  | 'wrong-password'
  | 'locked'
  | 'pin-mismatch'
  | 'not-a-server'
  | 'engine-missing'
  | 'failed';

/**
 * "A server" instead of this computer (docs/recipes/connect-the-desktop-app-to-a-server.md). The window
 * keeps its own page; the desktop app relays its requests to the server over HTTPS pinned to the certificate the
 * person checked. Each method rejects with an Error whose message is a `RemoteServerError`. After `connect` or
 * `disconnect` resolves, the window must reload: the engine it talks to changed.
 */
export interface PlatformRemoteServer {
  status(): Promise<RemoteServerStatus>;
  /** The certificate a server presents, read without sending it anything. */
  probe(address: string): Promise<RemoteServerProbe>;
  /** Signs in (the password is never stored) and puts the window on that server, pinned to `fingerprint`. */
  connect(url: string, fingerprint: string, password: string): Promise<void>;
  /** Back to this computer (the server's session ended, the choice forgotten). */
  disconnect(): Promise<void>;
}

/** One of the machine's network interfaces, as the LAN page lists them (server/core/lan/network.ts). */
export interface LanInterface {
  readonly name: string;
  readonly address: string;
  /** `a.b.c.d/prefix`. */
  readonly network: string;
  /** Only a private address (10/8, 172.16/12, 192.168/16) can serve the page. */
  readonly private: boolean;
  /** A Docker, WSL, VM or VPN interface: never picked automatically. */
  readonly virtual: boolean;
}

/** Why the page is not serving although it is on, or why it turned itself off (`network-changed`). */
export type LanProblem =
  'no-network' | 'engine-unavailable' | 'bind-failed' | 'choose-interface' | 'network-changed' | 'no-certificate';

/** The LAN page's state (server/core/lan/controller.ts). */
export interface LanStatus {
  readonly enabled: boolean;
  readonly running: boolean;
  readonly passwordSet: boolean;
  /**
   * Where the stored password came from: set in the app, or a served instance's start-up password; `account` once
   * the page signs in by the admin account (accounts plan, phase 1): its password is the account's.
   */
  readonly passwordSource: 'app' | 'startup' | 'account' | null;
  /** The engine runs as a served instance (`serve` with start-up settings): a start-up password only seeds the page's. */
  readonly served: boolean;
  readonly url: string | null;
  /** The page's own origin for previews (L.17), when running. */
  readonly previewUrl: string | null;
  /** HTTPS (L.17): false only when the person forced plain HTTP. */
  readonly tls: boolean;
  /** SHA-256 of the certificate the page presents (`AB:CD:…`), while it serves HTTPS: what a phone checks. */
  readonly fingerprint: string | null;
  /** The app's own pinned certificate (the one workers pin), or the person's own (LAN_TLS_CERT). */
  readonly certificate: 'app' | 'own' | null;
  readonly problem: LanProblem | null;
  /** The interface it serves on. */
  readonly interface: string | null;
  readonly interfaces: readonly LanInterface[];
  /** `no-password`: anyone on the network can open it; `plain-http` (forced): what crosses, the password too, is not encrypted. */
  readonly warnings: readonly ('no-password' | 'plain-http')[];
}

/** What Settings changes: on or off, a new password, an explicit "no password", or the interface. */
export interface LanPatch {
  readonly enabled?: boolean;
  readonly password?: string;
  readonly skipPassword?: boolean;
  readonly interface?: string;
  /** Force plain HTTP (not recommended: the password crosses in clear), or go back to HTTPS. */
  readonly plainHttp?: boolean;
}

/**
 * Why the page's own password change was refused (server/core/lan/page-password.ts), or `failed` when it could not be
 * asked at all. The page shows each one in words.
 */
export type LanPagePasswordRefusal =
  | 'wrong-origin'
  | 'json-required'
  | 'no-password'
  | 'signed-out'
  | 'locked'
  | 'too-large'
  | 'invalid'
  | 'wrong-password'
  | 'password-length'
  | 'mismatch'
  | 'failed';

/** What the page sends to change its own password: the current one, and the new one typed twice. */
export interface LanPagePasswordChange {
  readonly current: string;
  readonly password: string;
  readonly confirm: string;
}

/**
 * The page the desktop app serves on the person's network, as that page sees itself (A1.20, 2026-11-19). Its
 * one write to its own door is changing the password; turning it off or removing the password stays the desktop
 * app's (docs/architecture/lan-page.md › The page's own "Change password").
 */
export interface PlatformLanPage {
  /**
   * Changes the password (`POST /__lan/password` on the page's own origin, with its session cookie). Resolves with
   * how many other signed-in browsers were signed out; rejects with an `Error` whose message is a
   * `LanPagePasswordRefusal`.
   */
  changePassword(change: LanPagePasswordChange): Promise<{ readonly signedOut: number }>;
}

/**
 * The hub page (the hub build, src/platform/hub.ts): what the app asks the hub's page that frames it. Present only
 * there; every caller treats its absence as "not hosted by a hub".
 */
export interface PlatformHub {
  /** The relay's base (`/api/plugins/cuck/ui`): the API worker's base URL on this page. */
  readonly apiBase: string;
  /** The hub's CSRF token (its `csrf_token` cookie), sent as `x-csrf-token` with every request; null when unset. */
  csrfToken(): string | null;
  /**
   * Asks the hub's page to renew its sign-in; true once it did. Only for a sign-in the relay refused, never for an
   * engine that does not answer; held back after a refusal across every tab (src/platform/hub-session-refresh.ts), past
   * which only `manual` (the person pressed "Sign in again") asks.
   */
  refreshSession(options?: { readonly manual?: boolean }): Promise<boolean>;
  /** The hub URL that opens `path` (an app path) in this frame: what "Copy link" copies here. */
  pageLink(path: string): string;
  /** Tells the hub's page which app path is on screen (its URL follows). */
  postPath(path: string): void;
  /** Paths the hub's page asks the frame to show (its back/forward); answers the unsubscribe. */
  onPath(listener: (path: string) => void): () => void;
  /**
   * The business view the hub's page is in (`/b/<slug>/…`, its slug), sent as `x-autohub-business` with every
   * request; null when the page is in none (the hub answers from the sign-in's business) or has not said yet.
   */
  business(): string | null;
  /** Resolves once the hub's page has said its business view, or after a short wait when it does not answer. */
  businessReady(): Promise<void>;
  /** Changes of the hub page's business view; answers the unsubscribe. */
  onBusiness(listener: (business: string | null) => void): () => void;
  /**
   * The hub's preview door (hub API 2.10, `cuck-hub:preview-door`): the path the hub serves this app's previews under
   * (`/api/plugins/cuck/ui/preview/<door>`), which a preview's capability path (`/pf/…`, `/pv/…`, `/p/…`) follows, and
   * when it ends (ms since the epoch). Kept until shortly before it ends; a refusal says why.
   */
  previewDoor(): Promise<HubPreviewDoor>;
  /**
   * The hub's shell fullscreen (`cuck-hub:fullscreen`): AutoHUB's header, sidebar and dock hidden, so this app fills
   * the hub's window. The app's own Full screen toggle (the account menu) shows and changes it.
   */
  readonly fullscreen?: PlatformHubFullscreen;
}

/** What the hub's page says of its shell fullscreen. */
export interface HubFullscreenState {
  /** The hub's chrome is hidden right now. */
  readonly on: boolean;
  /** The hub's page offers fullscreen at all (false on a host without it). */
  readonly available: boolean;
}

/** The hub's shell fullscreen as the app sees and asks for it (src/platform/hub.ts). */
export interface PlatformHubFullscreen {
  /** What the hub's page last said; null until it has said. (Function properties: React hands them on unbound.) */
  readonly state: () => HubFullscreenState | null;
  /** Changes of `state()`; answers the unsubscribe. */
  readonly subscribe: (listener: () => void) => () => void;
  /** Asks for it on or off. On needs the person's click (the hub refuses it otherwise): call it inside one. */
  readonly set: (on: boolean) => void;
  /**
   * The app's toggle is on screen. While one is offered, the hub draws no Exit control over the app: the toggle (and
   * Esc) is the way out. Answers the release; the hub hears the last release only after a short grace, so a page change
   * that remounts the toggle never flashes the hub's control.
   */
  readonly offerToggle: () => () => void;
}

/** Why the hub's page gave no preview door: the person's app (or this plugin) is too old, the gate, or no answer. */
export type HubPreviewRefusal = 'needs-update' | 'not-permitted' | 'unavailable';

export type HubPreviewDoor =
  | { readonly ok: true; readonly base: string; readonly expiresAt: number }
  | { readonly ok: false; readonly reason: HubPreviewRefusal };

export interface Platform {
  readonly kind: PlatformKind;
  readonly os: OsName;
  readonly formFactor: FormFactor;
  /** 'meta' on macOS/iOS, 'ctrl' elsewhere. */
  readonly modKey: 'meta' | 'ctrl';
  /** True when a hardware keyboard and hover are the primary input (desktop affordances). */
  readonly finePointer: boolean;
  /** Opens http(s)/mailto URLs outside the app after the shared allowlist check; returns false if refused. */
  openExternal(url: string): Promise<boolean>;
  /** Must be called synchronously inside the user gesture (Safari/WKWebView reject after an await). */
  copyText(text: string): Promise<boolean>;
  /**
   * Reads text from the clipboard, inside the user gesture, where the browser allows it (`navigator.clipboard.readText`
   * in a secure context); null when it is refused, empty or not available (a plain field's own paste always works).
   * Absent: the platform cannot read the clipboard at all.
   */
  readClipboardText?(): Promise<string | null>;
  systemTheme(): ResolvedTheme;
  /** Fires when the OS theme changes (matchMedia; on Linux Tauri see ThemeController notes). */
  subscribeSystemTheme(listener: (theme: ResolvedTheme) => void): () => void;
  /** Sync native chrome (title bar) with the preference; no-op on the web. */
  applyThemePreference(preference: ThemePreference): Promise<void>;
  /**
   * Native shells only: the theme the window itself reports (Tauri `getCurrentWindow().theme()`), or null
   * when unknown. The ThemeController needs it for the Linux return-to-system workaround (tao#1378), where
   * `prefers-color-scheme` reads light after `setTheme(null)` even on a dark desktop. Absent on the web.
   */
  readNativeTheme?(): Promise<ResolvedTheme | null>;
  /** Show + focus the native window after the first committed render; no-op on the web. */
  revealWindow(): Promise<void>;
  /** Webview zoom factor (1 = 100%); on the web this is a no-op (browser zoom applies). */
  setZoom(factor: number): Promise<void>;
  readonly storage: PlatformStorage;
  /** System notifications; absent where the platform offers none (then the app never offers them). */
  readonly notifications?: PlatformNotifications;
  /** A new voice recording session; absent where the platform cannot record (then voice messages are not offered). */
  readonly voiceRecorder?: () => PlatformVoiceRecorder;
  /** A live microphone for voice mode; absent where the platform cannot stream from it (then voice mode is not offered). */
  readonly voiceStream?: () => PlatformVoiceStream;
  /** Speech playback for voice mode; absent where there is no Web Audio (voice mode then shows the words only). */
  readonly audioOutput?: () => PlatformAudioOutput;
  /** Capture and peer connections for calls; absent where the platform has neither (then calls are not offered). */
  readonly media?: PlatformMedia;
  /**
   * Saves a file the user asked for, from inside their gesture (the web hands it to the browser's downloads).
   * Resolves true once it was handed over, false when it could not be. Absent where the platform cannot save
   * files (then the app offers no Save or Download action, only Copy).
   */
  readonly saveFile?: (file: SaveFileRequest) => Promise<boolean>;
  /**
   * Opens the system print dialog for the current page (export's print view: "Save as PDF" is one of its printers).
   * The web and the desktop webviews that print (WebView2 on Windows, WebKitGTK on Linux) use `window.print()`;
   * absent where the platform cannot print (then the print view offers no Save as PDF action).
   */
  readonly print?: () => void;
  /**
   * Hands an error report to the reporting sink (src/platform/error-report.ts: a log line by default; replace it to
   * send reports to a service). Never throws. Called only by src/app/lifecycle/errors.
   */
  reportError(report: ErrorReport): void;
  /**
   * Updates of the installed app (the desktop app only; absent on the web, which is always current, and on
   * mobile, where the stores update apps).
   */
  readonly updates?: PlatformUpdates;
  /**
   * Links the operating system hands the running app (capability `reach.deepLinks`): the desktop app's custom URL
   * scheme (`<brand-slug>://…`, tauri-plugin-deep-link) and the app's own https links. Absent on the web, where a
   * link is simply a page load.
   */
  readonly deepLinks?: PlatformDeepLinks;
  /**
   * Desktop local mode: the coding agent's tools on a folder the user grants (the desktop app only; absent on the
   * web and on mobile). The app offers it only while `CAPABILITIES.code.localMode` is on.
   */
  readonly localTools?: PlatformLocalTools;
  /** Desktop only, with local mode on: the engine that runs the server's code on SQLite in this app. */
  readonly localEngine?: PlatformLocalEngine;
  /** A browser on the page the desktop app serves on the person's network (its marker is in the document) only. */
  readonly lanPage?: PlatformLanPage;
  /** The hub build only (config/hub.ts): this app framed by AutoHUB's cuck plugin, and its bridge to the hub's page. */
  readonly hub?: PlatformHub;
  /** Structured, content-free log line (native: plugin-log stdout; web: console in dev). */
  log(
    level: 'info' | 'warn' | 'error',
    event: string,
    fields?: Readonly<Record<string, string | number | boolean>>,
  ): void;
}
