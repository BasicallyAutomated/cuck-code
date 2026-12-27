/**
 * Turns the LAN page on and off (A1.20, L.17) and remembers the choice. The rules live here, not in the route:
 *  - off by default, and off until the person turns it on;
 *  - turning it on needs a password OR an explicit "no password" (`skipPassword: true`): never a silent open door.
 *    No password is allowed (2026-11-17): the answer then carries the `no-password` warning, and nothing is
 *    capped because of it (the gateway forwards every request unchanged, so sandboxed commands stay the default and
 *    a project or machine set to direct stays direct);
 *  - it serves on ONE interface the person picks (network.ts); with nothing picked it uses the machine's one physical
 *    private interface, and never a Docker, WSL or VM bridge;
 *  - it turns OFF when that interface moves to another network (its fingerprint changed: a laptop on another
 *    Wi-Fi). An interface that only went away (sleep, a Wi-Fi reconnect) stops serving and comes back on the same
 *    network;
 *  - previews are served on the page's own second origin (preview.ts), never on the page's;
 *  - the sign-ins (sessions.ts) outlive a restart of the app; setting, changing or clearing the password in the app
 *    ends every one, and so do the page turning off (the person's switch, or another network), plain HTTP turned on
 *    or off, and another interface picked;
 *  - the page itself may change its password (2026-11-19, page-password.ts), never turn the page off or remove
 *    the password: `changeFromPage` checks the current password under this file's lock, stores the new one as set in
 *    the app, and keeps the gateway running so the browser that changed it stays signed in (the gateway signs out
 *    the others). The change is logged and audited (`onPagePasswordChange`), never with the password;
 *  - a served instance's start-up password (`cuck serve --password-stdin`, the container's SERVE_PASSWORD) only SEEDS
 *    the password: it is stored when none is (or when the stored one came from an older start-up password), and a
 *    password set in the app wins at every later start. A `--no-password` start never clears a stored one. The
 *    start-up `reset` (`--reset-password`, SERVE_PASSWORD_RESET=1) replaces whatever is stored with the start-up
 *    choice (logged, never the password itself). The status says where the stored one came from (`passwordSource`);
 *  - (L.17) it serves HTTPS with the app's pinned certificate (or the person's own, tls.ts), the preview origin too.
 *    Plain HTTP on the same ports only redirects there and refuses a sign-in before reading it. Plain HTTP is served
 *    only when the person forces it (`plainHttp: true`), and the answer then carries the `plain-http` warning, which
 *    says that the password crosses in clear.
 */
import { networkInterfaces } from 'node:os';
import { createGateway, type Gateway } from './gateway.ts';
import type { AdminAccount } from '../auth/admin-account.ts';
import type { PersonAccounts } from '../auth/person-accounts.ts';
import { verifyPassword as verifyAccountPassword } from '../auth/password.ts';
import type { PagePasswordChange, PagePasswordOutcome } from './page-password.ts';
import {
  autoInterface,
  findInterface,
  fingerprintOf,
  listInterfaces,
  type InterfaceSource,
  type LanInterface,
} from './network.ts';
import { hashPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, verifyPassword } from './password.ts';
import { createPreviewOrigin, type PreviewOrigin } from './preview.ts';
import { createLanSessions, memoryLanSessionRows, type LanSessionStore } from './sessions.ts';
import type { LanPasswordSource, LanState, LanStateStore } from './state.ts';
import type { LanTlsIdentity } from './tls.ts';

/** Why it is not serving although it is on (or, `network-changed`, why it turned itself off). */
export type LanProblem =
  | 'no-network'
  | 'engine-unavailable'
  | 'bind-failed'
  | 'choose-interface'
  | 'network-changed'
  /** HTTPS was wanted and no certificate could be had (the person's own files unreadable or not matching). */
  | 'no-certificate';
/**
 * What the settings must say while it is on: no password (anyone on the network), plain HTTP (the person forced it:
 * what crosses is sent in clear, the password included).
 */
export type LanWarning = 'no-password' | 'plain-http';

export interface LanStatus {
  /** The person's choice (persisted). */
  readonly enabled: boolean;
  /** Whether the page is being served right now. */
  readonly running: boolean;
  readonly passwordSet: boolean;
  /** Where the stored password came from: set in the app, or the served instance's start-up password. */
  /** `account`: the page signs in by the admin account (accounts plan, phase 1), its password the account's. */
  readonly passwordSource: LanPasswordSource | 'account' | null;
  /** The engine was started by `cuck serve` with its start-up settings (a served instance): the reset line is shown. */
  readonly served: boolean;
  /** The address a phone opens, when running. */
  readonly url: string | null;
  /** The page's preview origin, when running. */
  readonly previewUrl: string | null;
  /** Whether the page is HTTPS (false only when the person forced plain HTTP). */
  readonly tls: boolean;
  /** The SHA-256 fingerprint of the certificate it presents (`AB:CD:…`), while it serves HTTPS. */
  readonly fingerprint: string | null;
  /** Whose certificate: the app's own pinned one (L.18), or the person's (LAN_TLS_CERT / LAN_TLS_KEY). */
  readonly certificate: LanTlsIdentity['source'] | null;
  readonly problem: LanProblem | null;
  /** The interface it serves on: the person's pick, or the one it took. */
  readonly interface: string | null;
  /** Every IPv4 interface of the machine, with its address (the person picks one). */
  readonly interfaces: readonly LanInterface[];
  readonly warnings: readonly LanWarning[];
}

export interface LanPatch {
  readonly enabled?: boolean;
  readonly password?: string;
  /** Explicitly choose no password (the page is open to everyone on the network). */
  readonly skipPassword?: boolean;
  /** The interface to serve on (a name from `interfaces`). */
  readonly interface?: string;
  /** Force plain HTTP (true) or go back to HTTPS (false). Plain HTTP sends the password in clear: never the default. */
  readonly plainHttp?: boolean;
  /** A served instance's start-up settings (`cuck serve`): never sent by Settings. */
  readonly startup?: LanStartup;
}

/**
 * What `cuck serve` starts the page with. `password` (stdin) is stored only when no password is; `none` (the
 * `--no-password` start) opens a page that has none, and never clears one set in the app. `reset` replaces whatever is
 * stored with the start-up choice: the forgotten-password way back.
 */
export interface LanStartup {
  readonly password?: string;
  readonly none?: boolean;
  readonly reset?: boolean;
}

export class LanError extends Error {
  readonly code: 'password-required' | 'password-length' | 'conflict' | 'interface-unknown';
  constructor(code: LanError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

export interface LanControllerOptions {
  readonly store: LanStateStore;
  /** The engine's loopback origin, once it listens. */
  readonly engineUrl: () => string | null;
  readonly engineToken: string;
  readonly webRoot?: string | undefined;
  /** The product name on the sign-in page (the server's APP_NAME). */
  readonly appName: string;
  /** This build's id (CUCK_BUILD_ID) for the deploy runner's version check (health-routes.ts); null: a hand build. */
  readonly buildId?: string | null;
  readonly port: number;
  /** The preview origin's port (0 = any free port). */
  readonly previewPort?: number;
  /** Overrides the interface choice with one address (LAN_BIND: tests, a headless box); no network watch then. */
  readonly bindAddress?: string | undefined;
  /** The machine's interfaces (default `os.networkInterfaces`; a test hands in its own). */
  readonly interfaces?: InterfaceSource;
  /** How often the network is checked while it is on (default 5 s). */
  readonly checkEveryMs?: number;
  /** Headers on the web build's files (its CSP), for the preview origin now in use (the gateway's `pageHeaders`). */
  readonly pageHeaders?: (previewOrigin: string | null) => Readonly<Record<string, string>>;
  /**
   * The certificate the page serves HTTPS with (tls.ts), read at each start; it throws when none can be had (the
   * page then waits with `no-certificate`). Absent: the embedder serves plain HTTP (a test of the gateway alone).
   */
  readonly certificate?: () => LanTlsIdentity;
  readonly log?: { warn(object: object, message: string): void; info?(object: object, message: string): void };
  /** Where the page's sign-ins are kept (sessions.ts): the app's database. Absent: memory (tests of the page alone). */
  readonly sessions?: LanSessionStore;
  /** After the page changed its own password (the module audits it). Its failure is logged, never the change's. */
  readonly onPagePasswordChange?: (change: { readonly peer: string }) => Promise<void>;
  /** The account the page signs in by once onboarding is done (the gateway's `account`); absent: never. */
  readonly account?: (() => Promise<AdminAccount | null>) & { readonly forget?: () => void };
  /** The other people the page signs in once it signs in by account (the gateway's `people`); absent: only the admin. */
  readonly people?: Pick<PersonAccounts, 'byEmail' | 'enabled'>;
  /**
   * Sets that account's password (accounts plan, phase 1). Once the page signs in by account, every way of setting
   * the page's password sets the account's instead: the page's own change, the app's Settings › Open on my network
   * (the admin's reset from the desktop) and the start-up reset (`cuck serve --reset-password`).
   */
  readonly setAccountPassword?: (password: string) => Promise<void>;
}

export interface LanController {
  status(): LanStatus;
  apply(patch: LanPatch): Promise<LanStatus>;
  /** Starts the page when the saved choice is on (at engine start). */
  start(): Promise<LanStatus>;
  /** Re-reads the network now (the timer does this every `checkEveryMs`). */
  check(): Promise<LanStatus>;
  /**
   * The page's own password change (page-password.ts): the current password must verify against the stored hash;
   * `password` (already within the rules) is then stored as set in the app, or null only checks. Never restarts the
   * page, never clears the password, never touches anything else.
   */
  changeFromPage(change: PagePasswordChange): Promise<PagePasswordOutcome>;
  stop(): Promise<void>;
}

const DEFAULT_CHECK_MS = 5_000;

function checkLength(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new LanError(
      'password-length',
      `The password needs ${String(MIN_PASSWORD_LENGTH)} to ${String(MAX_PASSWORD_LENGTH)} characters.`,
    );
  }
}

export function createLanController(options: LanControllerOptions): LanController {
  let state: LanState = options.store.load();
  const sessions: LanSessionStore = options.sessions ?? createLanSessions({ rows: memoryLanSessionRows() });
  const source: InterfaceSource = options.interfaces ?? networkInterfaces;
  const interfacesNow = (): readonly LanInterface[] => listInterfaces(source());
  let gateway: Gateway | null = null;
  let preview: PreviewOrigin | null = null;
  let boundHost: string | null = null;
  let url: string | null = null;
  let previewUrl: string | null = null;
  let identity: LanTlsIdentity | null = null;
  let problem: LanProblem | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let served = false;
  // Serialises apply/start/check/stop: two switches flipped at once must not bind twice.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = queue.then(fn, fn);
    queue = next.catch(() => undefined);
    return next;
  };

  /** Whether the page signs in by account (onboarding done), as last read; refreshed by every change and check. */
  let byAccount = false;
  const accountNow = async (): Promise<AdminAccount | null> => {
    const account = (await options.account?.()) ?? null;
    byAccount = account !== null;
    return account;
  };
  /** Sets the account's password and makes the gateway read it at once. */
  const setAccountPassword = async (password: string): Promise<void> => {
    if (options.setAccountPassword === undefined) throw new LanError('conflict', 'This page cannot set its account.');
    await options.setAccountPassword(password);
    options.account?.forget?.();
  };

  const save = (next: LanState) => {
    options.store.save(next);
    state = next;
  };

  /** Whether the page is to be HTTPS: always, unless the person forced plain HTTP (or the embedder gave no certificate). */
  const wantsTls = (): boolean => options.certificate !== undefined && !state.plainHttp;

  const status = (): LanStatus => {
    const warnings: LanWarning[] = [];
    if (state.enabled && state.passwordHash === null && !byAccount) warnings.push('no-password');
    if (state.enabled && !wantsTls()) warnings.push('plain-http');
    return {
      enabled: state.enabled,
      running: gateway !== null,
      passwordSet: byAccount || state.passwordHash !== null,
      passwordSource: byAccount ? 'account' : state.passwordHash === null ? null : state.passwordSource,
      served,
      url,
      previewUrl,
      tls: wantsTls(),
      fingerprint: identity?.fingerprint ?? null,
      certificate: identity?.source ?? null,
      problem,
      interface: state.interfaceName,
      interfaces: interfacesNow(),
      warnings,
    };
  };

  async function halt(): Promise<void> {
    const [g, p] = [gateway, preview];
    gateway = null;
    preview = null;
    boundHost = null;
    url = null;
    previewUrl = null;
    identity = null;
    await Promise.all([g?.close(), p?.close()]);
  }

  /** The page moved to another network: it turns off, and stays off until the person turns it on there. */
  async function offForNetwork(): Promise<void> {
    await halt();
    await sessions.removeAll();
    save({ ...state, enabled: false });
    problem = 'network-changed';
  }

  /** The address to serve on, or the problem that stops it (recording the pick and its network at the first run). */
  async function chooseHost(): Promise<string | null> {
    if (options.bindAddress !== undefined) return options.bindAddress;
    const list = interfacesNow();
    const chosen = state.interfaceName === null ? autoInterface(list) : findInterface(list, state.interfaceName);
    if (chosen === null) {
      problem = state.interfaceName === null && list.some((i) => i.private) ? 'choose-interface' : 'no-network';
      return null;
    }
    const network = fingerprintOf(chosen);
    if (state.network !== null && state.network !== network) {
      await offForNetwork();
      return null;
    }
    if (state.network === null || state.interfaceName === null) {
      save({ ...state, interfaceName: chosen.name, network });
    }
    return chosen.address;
  }

  function watch(): void {
    if (timer !== null || options.bindAddress !== undefined) return;
    timer = setInterval(() => {
      void serial(async () => {
        await accountNow();
        return check();
      }).catch((error: unknown) => {
        options.log?.warn({ err: error }, 'the LAN page could not check the network');
      });
    }, options.checkEveryMs ?? DEFAULT_CHECK_MS);
    timer.unref();
  }

  async function run(): Promise<void> {
    await halt();
    problem = null;
    if (!state.enabled) return;
    watch();
    const engineUrl = options.engineUrl();
    if (engineUrl === null) {
      problem = 'engine-unavailable';
      return;
    }
    const host = await chooseHost();
    if (host === null) return;
    let tls: LanTlsIdentity | undefined;
    if (wantsTls()) {
      try {
        tls = options.certificate?.();
      } catch (error) {
        // Never a silent fall back to plain HTTP: the person forces that, or the page waits.
        problem = 'no-certificate';
        options.log?.warn({ err: error }, 'the LAN page has no certificate to serve HTTPS with');
        return;
      }
    }
    const scheme = tls === undefined ? 'http' : 'https';
    let previewOrigin: string | null = null;
    const g = createGateway({
      engineUrl,
      engineToken: options.engineToken,
      webRoot: options.webRoot,
      passwordHash: () => state.passwordHash,
      appName: options.appName,
      buildId: options.buildId ?? null,
      previewOrigin: () => previewOrigin,
      changePassword: (change) => serial(() => changeFromPage(change)),
      sessions,
      ...(options.account === undefined ? {} : { account: options.account }),
      ...(options.people === undefined ? {} : { people: options.people }),
      ...(options.pageHeaders === undefined ? {} : { pageHeaders: options.pageHeaders }),
      ...(tls === undefined ? {} : { tls }),
    });
    const p = createPreviewOrigin({ engineUrl, ...(tls === undefined ? {} : { tls }) });
    let ports: readonly [number, number];
    try {
      ports = [await g.listen(host, options.port), await p.listen(host, options.previewPort ?? 0)];
    } catch (error) {
      await Promise.all([g.close(), p.close()]);
      problem = 'bind-failed';
      options.log?.warn({ err: error }, 'the LAN page could not start');
      return;
    }
    gateway = g;
    preview = p;
    boundHost = host;
    previewOrigin = `${scheme}://${host}:${String(ports[1])}`;
    url = `${scheme}://${host}:${String(ports[0])}`;
    previewUrl = previewOrigin;
    identity = tls ?? null;
  }

  /** What the timer runs: the chosen interface gone (stop, wait), on another network (off), its address renewed. */
  async function check(): Promise<LanStatus> {
    if (!state.enabled || options.bindAddress !== undefined) return status();
    const name = state.interfaceName;
    if (name === null) {
      // Nothing picked or taken yet (no interface, or several to choose from): try again.
      if (gateway === null) await run();
      return status();
    }
    const chosen = findInterface(interfacesNow(), name);
    if (chosen === null) {
      // Gone for now (sleep, a Wi-Fi reconnect): stop serving, and come back on the same network.
      await halt();
      problem = 'no-network';
      return status();
    }
    if (state.network !== null && fingerprintOf(chosen) !== state.network) {
      await offForNetwork();
      return status();
    }
    if (gateway === null || boundHost !== chosen.address) await run();
    return status();
  }

  /** The page's own change (the rules in this file's header). The new password's rules were checked by the gateway. */
  async function changeFromPage(change: PagePasswordChange): Promise<PagePasswordOutcome> {
    const account = await accountNow();
    if (account !== null) {
      if (!(await verifyAccountPassword(change.current, account.passwordHash))) return 'wrong-password';
      if (change.password === null) return 'verified';
      checkLength(change.password);
      await setAccountPassword(change.password);
      options.log?.warn(
        { peer: change.peer },
        'the admin account password was changed from the LAN page; the other signed-in browsers were signed out',
      );
      await options.onPagePasswordChange?.({ peer: change.peer }).catch((error: unknown) => {
        options.log?.warn({ err: error }, 'the LAN page password change could not be audited');
      });
      return 'changed';
    }
    const stored = state.passwordHash;
    if (stored === null) return 'no-password';
    if (!(await verifyPassword(change.current, stored))) return 'wrong-password';
    if (change.password === null) return 'verified';
    checkLength(change.password);
    // No restart: the gateway reads the hash per request, and the browser that changed it stays signed in.
    save({ ...state, passwordHash: await hashPassword(change.password), passwordSource: 'app' });
    options.log?.warn(
      { peer: change.peer },
      'the LAN password was changed from the page; the other signed-in browsers were signed out',
    );
    await options.onPagePasswordChange?.({ peer: change.peer }).catch((error: unknown) => {
      options.log?.warn({ err: error }, 'the LAN page password change could not be audited');
    });
    return 'changed';
  }

  /**
   * The start-up settings once the page signs in by account: the account keeps its own password, so a start-up
   * password only seeds the page before onboarding. Only a reset with a password (`--reset-password
   * --password-stdin`, the forgotten-password way back) sets the account's; a reset to no password is refused, since
   * an account always has one. Answers whether the account's password was set (which signs every browser out).
   */
  async function seedAccount(account: AdminAccount, startup: LanStartup): Promise<boolean> {
    if (startup.reset !== true || startup.password === undefined) {
      if (startup.reset === true && startup.none === true) {
        options.log?.warn({}, 'the start-up reset to no password was not used: the admin account always has one');
      } else if (startup.password !== undefined) {
        options.log?.info?.({}, 'the LAN page signs in with the admin account; the start-up password was not used');
      }
      return false;
    }
    if (await verifyAccountPassword(startup.password, account.passwordHash)) return false;
    await setAccountPassword(startup.password);
    options.log?.warn({}, 'the admin account password was reset to the start-up password');
    return true;
  }

  /** The start-up settings applied to the stored password (the rules in this file's header). */
  async function seed(current: LanState, startup: LanStartup): Promise<LanState> {
    const stored = current.passwordHash;
    if (startup.reset === true) {
      if (startup.password !== undefined) {
        // The stored one already is the start-up password (a container that keeps SERVE_PASSWORD_RESET=1): kept as
        // stored, so a restart does not count as a password change and sign everyone out.
        if (stored !== null && (await verifyPassword(startup.password, stored))) {
          return { ...current, passwordSource: 'startup' };
        }
        options.log?.warn({}, 'the LAN password was reset to the start-up password');
        return { ...current, passwordHash: await hashPassword(startup.password), passwordSource: 'startup' };
      }
      if (startup.none === true) {
        options.log?.warn({}, 'the LAN password was reset: the start-up settings ask for no password');
        return { ...current, passwordHash: null, passwordSource: null };
      }
      return current;
    }
    if (startup.password === undefined) return current;
    if (stored === null) {
      return { ...current, passwordHash: await hashPassword(startup.password), passwordSource: 'startup' };
    }
    // The stored one IS the start-up password (also a file from before the source was kept): unchanged, from start-up.
    if (await verifyPassword(startup.password, stored)) return { ...current, passwordSource: 'startup' };
    // A password set in the app wins over the start-up settings.
    if (current.passwordSource === 'app') {
      options.log?.info?.(
        {},
        'the LAN page keeps the password set in the app; the start-up password was not used (reset it with --reset-password)',
      );
      return current;
    }
    // The start-up password itself changed (SERVE_PASSWORD edited) and nobody set one in the app: it follows.
    options.log?.info?.({}, 'the LAN password follows the changed start-up password');
    return { ...current, passwordHash: await hashPassword(startup.password), passwordSource: 'startup' };
  }

  return {
    status,
    start: () =>
      serial(async () => {
        await sessions.expire();
        await accountNow();
        await run();
        return status();
      }),
    check: () =>
      serial(async () => {
        await accountNow();
        return check();
      }),
    changeFromPage: (change) => serial(() => changeFromPage(change)),
    stop: () =>
      serial(async () => {
        if (timer !== null) clearInterval(timer);
        timer = null;
        await halt();
      }),
    apply: (patch) =>
      serial(async () => {
        let next = state;
        const { startup } = patch;
        const account = await accountNow();
        /** By account: the account's password was set here, which signs every browser out. */
        let accountPasswordSet = false;
        if (startup !== undefined) {
          if (patch.password !== undefined || patch.skipPassword === true) {
            throw new LanError('conflict', 'The start-up settings and a password change go in separate requests.');
          }
          if (startup.password !== undefined && startup.none === true) {
            throw new LanError('conflict', 'Choose a start-up password or none, not both.');
          }
          if (startup.password !== undefined) checkLength(startup.password);
          if (account === null) next = await seed(next, startup);
          else accountPasswordSet = await seedAccount(account, startup);
          served = true;
        }
        if (account !== null && patch.skipPassword === true) {
          throw new LanError('conflict', 'This page signs in with your account, which always has a password.');
        }
        if (patch.password !== undefined) {
          checkLength(patch.password);
          if (patch.skipPassword === true) throw new LanError('conflict', 'Choose a password or skip it, not both.');
          if (account !== null) {
            // The admin's reset from the desktop (2026-12-01: password recovery is an admin reset).
            await setAccountPassword(patch.password);
            accountPasswordSet = true;
            options.log?.warn({}, 'the admin account password was set in the app; every browser was signed out');
          } else next = { ...next, passwordHash: await hashPassword(patch.password), passwordSource: 'app' };
        } else if (patch.skipPassword === true) {
          next = { ...next, passwordHash: null, passwordSource: null };
        }
        if (patch.interface !== undefined) {
          if (findInterface(interfacesNow(), patch.interface) === null) {
            throw new LanError('interface-unknown', 'That interface has no private network address right now.');
          }
          // A new pick is a new network to remember.
          if (patch.interface !== next.interfaceName) next = { ...next, interfaceName: patch.interface, network: null };
        }
        if (patch.enabled !== undefined) next = { ...next, enabled: patch.enabled };
        if (patch.plainHttp !== undefined) next = { ...next, plainHttp: patch.plainHttp };
        const turningOn = next.enabled && !state.enabled;
        // Opening the network door needs a password, or the person's explicit "no password" in this very request (a
        // `--no-password` start is that choice too).
        if (
          turningOn &&
          account === null &&
          next.passwordHash === null &&
          patch.skipPassword !== true &&
          startup?.none !== true
        ) {
          throw new LanError(
            'password-required',
            'Set a password, or choose to skip it. Skipping is not recommended: anyone on your Wi-Fi could open the app.',
          );
        }
        // Turned on here: this is the network the person trusts, remembered at the first run.
        if (turningOn) next = { ...next, network: null };
        const restart =
          next.enabled !== state.enabled ||
          next.passwordHash !== state.passwordHash ||
          next.interfaceName !== state.interfaceName ||
          next.plainHttp !== state.plainHttp ||
          (next.enabled && gateway === null && patch.enabled === true);
        // A password set, changed or cleared, the page turned off, plain HTTP turned on or off, or another interface
        // picked, signs every browser out (the sign-ins are kept in the database and outlive the gateway's restart,
        // sessions.ts). Plain HTTP: a token that crossed in clear, or a cookie made without `Secure`, must never
        // outlive the switch back to HTTPS. These are the changes that restarted the gateway, and so signed everyone
        // out, while the sign-ins were kept in its memory.
        const signOut =
          accountPasswordSet ||
          next.passwordHash !== state.passwordHash ||
          (state.enabled && !next.enabled) ||
          next.plainHttp !== state.plainHttp ||
          next.interfaceName !== state.interfaceName;
        save(next);
        if (signOut) await sessions.removeAll();
        if (!next.enabled && problem !== null) problem = null;
        if (restart) await run();
        return status();
      }),
  };
}
