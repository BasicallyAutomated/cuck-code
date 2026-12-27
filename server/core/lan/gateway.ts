/**
 * The LAN gateway (A1.20): the desktop app's web page, served on the person's own network.
 *
 * The local-mode engine (A1.17) stays on loopback with its launch token. This is a second, separate listener bound
 * to the machine's LAN address only, in front of it:
 *  - it serves the web build (static files, single-page fallback);
 *  - it proxies `/v1/*` and the realtime socket to the engine, adding the launch token the phone never sees;
 *  - when a password is set it refuses everything else until the phone has signed in (`/__lan/login`, a scrypt
 *    check, an HttpOnly session cookie, a per-address lockout). No password means open to the network: that is the
 *    person's explicit choice, said in the settings. The sign-ins are kept in the app's database (sessions.ts), so a
 *    restart of the app keeps every browser, phone and linked desktop window signed in; the lockout stays in memory;
 *  - a peer on the loopback is never asked (the desktop app itself, localhost);
 *  - a page signed in with the password also carries the person's press key (../auth/person-press.ts: Approve /
 *    Publish on a hub card); a loopback peer without a session and an open page never do;
 *  - the engine's own control routes (`/v1/lan`) are never reachable through it, whoever signed in. The one write a
 *    signed-in page may make to its door is its own password change (`/__lan/password`, page-password.ts): the
 *    current password again, then every other signed-in browser is signed out;
 *  - (L.17) the page it serves is marked as served by the engine (`ENGINE_PAGE_META`), so the web app calls `/v1` on
 *    its own origin; the realtime upgrade carries the launch token as `Authorization`, which the hub accepts in
 *    local mode (the phone's `hello` names only a placeholder); previews are sent to their own origin (preview.ts)
 *    and never run on this one;
 *  - (L.17, TLS) it serves HTTPS with the app's pinned certificate (tls.ts); plain HTTP on its port only redirects
 *    there, and refuses a sign-in before reading it. The session cookie is then `Secure`, so it never crosses plain
 *    HTTP either. Plain HTTP is served only when the person forced it;
 *  - (P6) text goes out compressed, Brotli or gzip by Accept-Encoding (./compress.ts): the static files, the page
 *    itself (with an ETag, so a reload that changed nothing is a 304) and the engine's JSON answers over 1 kB.
 */
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import type { Socket } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';
import { ENGINE_PAGE_META } from '../../../src/api/worker/local-engine.ts';
import { namesAccount, type AdminAccount } from '../auth/admin-account.ts';
import type { PersonAccounts } from '../auth/person-accounts.ts';
import { personPressHeaders } from '../auth/person-press.ts';
import { passwordSignsIn, signInLockout } from '../auth/sign-in.ts';
import { crossesForwarder, forwardedFor, forwardedPerson } from '../http/client-ip.ts';
import { acceptedEncoding, compressBuffer, compressedFile, isCompressible } from './compress.ts';
import { forwardHttp, forwardUpgrade, refuseUpgrade } from './forward.ts';
import { answerHealthRoute } from './health-routes.ts';
import { isLoopbackPeer } from './network.ts';
import { changePagePassword, type PagePasswordChange, type PagePasswordOutcome } from './page-password.ts';
import { verifyPassword } from './password.ts';
import { pathOf } from './path.ts';
import {
  createLanSessions,
  memoryLanSessionRows,
  SESSION_MS,
  type LanSessionStore,
  type LanSignIn,
} from './sessions.ts';
import { fromThisPage } from './local-page.ts';
import { createTlsListener, LOGIN_PATH, PASSWORD_PATH, type LanTlsIdentity } from './tls.ts';

export { pathOf };

/** `<meta name=… content="lan">`, added to the page the gateway serves: the web app reads it (src/app/local-engine.ts). */
export { ENGINE_PAGE_META };

const COOKIE = 'cuck_lan';
const MAX_LOGIN_BODY = 4_096;
const LOGOUT_PATH = '/__lan/logout';
/** The engine's first-run onboarding (server/features/auth/onboarding.ts): see `adoptOnboarder`. */
const ONBOARDING_PATH = '/v1/auth/onboarding';

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
};

export interface GatewayOptions {
  /** The engine's loopback origin (`http://127.0.0.1:port`). */
  readonly engineUrl: string;
  /** The engine's launch token, added to every proxied request. */
  readonly engineToken: string;
  /** The web build's folder; undefined answers a plain "no web build" page. */
  readonly webRoot?: string | undefined;
  /** The password's scrypt hash; null = no password (open). Read per request, so a change applies at once. */
  readonly passwordHash: () => string | null;
  /** The product name on the sign-in page (the server's APP_NAME). */
  readonly appName: string;
  /** This build's id for the deploy runner's anonymous routes (health-routes.ts); null or absent: a hand build. */
  readonly buildId?: string | null;
  /** The preview origin (`http://<address>:<port>`), where `/p/` and `/pv/` are sent; null: previews answer 404. */
  readonly previewOrigin?: () => string | null;
  /**
   * Headers on the page's own files (the web build's CSP and security headers, config/csp.ts), for the preview origin
   * now in use: the page's `frame-src` names it, so the editor's Preview tab may frame its previews.
   */
  readonly pageHeaders?: (previewOrigin: string | null) => Readonly<Record<string, string>>;
  /**
   * The certificate to serve HTTPS with (L.17, tls.ts): plain HTTP on the same port then only redirects there, and a
   * sign-in sent over it is refused before its body is read. Absent: plain HTTP (the person forced it, said in the
   * settings as `plain-http`).
   */
  readonly tls?: LanTlsIdentity;
  /**
   * The page is for this computer's own browser only (`cuck open`): it has no password, so every request must name
   * this very page (./local-page.ts), or any web site the person visits could drive the engine through it.
   */
  readonly thisComputerOnly?: boolean;
  /**
   * The page's own password change (page-password.ts): checks the current password and stores the new one (the
   * controller's `changeFromPage`). Absent: `POST /__lan/password` answers 404.
   */
  readonly changePassword?: (change: PagePasswordChange) => Promise<PagePasswordOutcome>;
  /** Where the sign-ins are kept (sessions.ts): the app's database. Absent: memory (a gateway on its own, in tests). */
  readonly sessions?: LanSessionStore;
  /**
   * The account the page signs in by (accounts plan, phase 1; ../auth/admin-account.ts): once first-run onboarding
   * has made the app's admin, the page always asks for a sign-in, checks the account's email and password
   * (argon2id), and accepts only sign-ins made that way; the shared page password (`passwordHash`) and an open page no
   * longer apply. Null (before onboarding) or absent: the page keeps its shared password, as before.
   */
  readonly account?: (() => Promise<AdminAccount | null>) & { readonly forget?: () => void };
  /**
   * The other people who sign in here once the page signs in by account (accounts phase 2c;
   * ../auth/person-accounts.ts): a sign-in naming an enabled person by email checks that person's own password, and a
   * sign-in counts while its person is enabled. An email-less sign-in still means the admin (`account`). Absent: only
   * the admin signs in (phase 1).
   */
  readonly people?: Pick<PersonAccounts, 'byEmail' | 'enabled'>;
  readonly now?: () => number;
}

export interface Gateway {
  listen(host: string, port: number): Promise<number>;
  close(): Promise<void>;
}

/** A request path that reaches the engine's own control routes, however it is spelled. */
export function isControlPath(rawUrl: string): boolean {
  const path = pathOf(rawUrl);
  return path === null || /^\/v1\/lan(\/|$)/i.test(path);
}

/**
 * Whether a sign-in's `Origin` is this page. A form post under `Referrer-Policy: no-referrer` carries `Origin: null`,
 * which is allowed (the password and the SameSite cookie are the protection); anything else must name this host.
 * Never throws: a malformed value is a refusal, not a crash of the engine.
 */
export function originAllowed(origin: string, host: string | undefined): boolean {
  if (origin === 'null') return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function cookieOf(headers: IncomingHttpHeaders): string | null {
  for (const part of (headers.cookie ?? '').split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === COOKIE) return rest.join('=');
  }
  return null;
}

/** The web build's index.html with the engine-page marker first in its head (the build itself is never changed). */
export function markEnginePage(html: string): string {
  const meta = `<meta name="${ENGINE_PAGE_META}" content="lan">`;
  const head = /<head[^>]*>/i.exec(html);
  return head === null
    ? meta + html
    : html.slice(0, head.index + head[0].length) + meta + html.slice(head.index + head[0].length);
}

/** A path of a preview or a published build (`/p/<id>/…`, `/pv/<id>/…`), which runs on the preview origin only. */
export function isPreviewRoute(path: string): boolean {
  return /^\/(p|pv|pf)\/[^/]+(\/|$)/.test(path);
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
} as const;

/** Text for HTML (the product name is configuration, never markup). */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);
}

/** `byAccount`: the page signs in by account (email and password), else with its shared password. */
function loginPage(appName: string, note: string | null, byAccount = false): string {
  const name = escapeHtml(appName);
  const message = note === null ? '' : `<p class="note" role="alert">${note}</p>`;
  if (byAccount) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${name}</title><style>
:root{color-scheme:light dark;font-family:system-ui,sans-serif}
body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:16px;box-sizing:border-box}
main{width:100%;max-width:22rem;display:grid;gap:12px}
h1{font-size:1.25rem;margin:0}p{margin:0;opacity:.8;font-size:.9rem}label{display:grid;gap:4px;font-size:.9rem}
input,button{font:inherit;padding:.7rem .8rem;border-radius:8px;border:1px solid #8885;min-height:44px;box-sizing:border-box}
button{cursor:pointer;font-weight:600}.note{color:#c0392b;opacity:1}
</style></head><body><main><h1>${name}</h1><p>Sign in with your ${name} account.</p>${message}
<form id="sign-in" method="post" action="${LOGIN_PATH}" style="display:grid;gap:12px">
<label>Email<input name="email" type="email" autocomplete="username" required autofocus></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required></label>
<button type="submit">Sign in</button></form></main></body></html>`;
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${name}</title><style>
:root{color-scheme:light dark;font-family:system-ui,sans-serif}
body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:16px;box-sizing:border-box}
main{width:100%;max-width:22rem;display:grid;gap:12px}
h1{font-size:1.25rem;margin:0}p{margin:0;opacity:.8;font-size:.9rem}
input,button{font:inherit;padding:.7rem .8rem;border-radius:8px;border:1px solid #8885;min-height:44px;box-sizing:border-box}
button{cursor:pointer;font-weight:600}.note{color:#c0392b;opacity:1}
</style></head><body><main><h1>${name}</h1><p>This desktop app is shared on your network. Enter its password to open it.</p>${message}
<form id="sign-in" method="post" action="${LOGIN_PATH}" style="display:grid;gap:12px">
<input name="password" type="password" autocomplete="current-password" placeholder="Password" required autofocus aria-label="Password">
<button type="submit">Open</button></form></main></body></html>`;
}

export function createGateway(options: GatewayOptions): Gateway {
  const now = options.now ?? Date.now;
  const engine = new URL(options.engineUrl);
  /** ` Secure` on the session cookie when the page is HTTPS: the browser then never sends it over plain HTTP. */
  const secure = options.tls === undefined ? '' : ' Secure;';
  const sessions: LanSessionStore = options.sessions ?? createLanSessions({ rows: memoryLanSessionRows(), now });
  /** The per-address lockout of the sign-in AND the page's password change (../auth/sign-in.ts). */
  const lockout = signInLockout(now);

  /** The key of the sign-in this request's cookie names, while it is valid; null otherwise (sessions.ts). */
  const sessionOf = async (headers: IncomingHttpHeaders): Promise<string | null> => {
    const token = cookieOf(headers);
    return token === null ? null : sessions.find(token);
  };
  /** The same, with who signed in. */
  const signInOf = async (headers: IncomingHttpHeaders): Promise<LanSignIn | null> => {
    const token = cookieOf(headers);
    return token === null ? null : sessions.signIn(token);
  };
  /** The account the page signs in by now (`GatewayOptions.account`), or null: the shared page password applies. */
  const accountNow = async (): Promise<AdminAccount | null> => (await options.account?.()) ?? null;
  /**
   * The live sign-in this request carries when it counts now: by account when there is one (the admin's, or an
   * enabled person's: `people`), else any.
   */
  const countedSignIn = async (req: IncomingMessage, account: AdminAccount | null): Promise<LanSignIn | null> => {
    const signIn = await signInOf(req.headers);
    if (signIn === null || account === null) return signIn;
    if (signIn.userId === null) return null;
    if (signIn.userId === account.userId) return signIn;
    return (await options.people?.enabled(signIn.userId)) === true ? signIn : null;
  };
  /** Whether this request carries a live sign-in that counts now (`countedSignIn`). */
  const signedIn = async (req: IncomingMessage, account: AdminAccount | null): Promise<boolean> =>
    (await countedSignIn(req, account)) !== null;
  /** Whether this request carries the admin's own sign-in (by account), or any live one before (the page password). */
  const signedInAsAccount = async (req: IncomingMessage, account: AdminAccount | null): Promise<boolean> => {
    if (account === null) return (await sessionOf(req.headers)) !== null;
    return (await signInOf(req.headers))?.userId === account.userId;
  };

  /** The lockout's three (five wrong passwords, then a minute): `lockedOut` also goes to the page's password change. */
  const lockedOut = (peer: string): boolean => lockout.lockedOut(peer);
  const failed = (peer: string): void => {
    lockout.failed(peer);
  };
  const succeeded = (peer: string): void => {
    lockout.succeeded(peer);
  };

  /** Whether this request may reach the engine and the web build. */
  const allowed = async (req: IncomingMessage): Promise<boolean> => {
    if (isLoopbackPeer(req.socket.remoteAddress)) return true;
    const account = await accountNow();
    // Once the page signs in by account it is never open, and a sign-in made with the shared password no longer counts.
    if (account === null && options.passwordHash() === null) return true;
    return signedIn(req, account);
  };

  /**
   * The sign-in that names this request's person (accounts phase 2), when the page signs in by account and the sign-in
   * counts; null otherwise (the engine then answers as its first person: the desktop at this machine, an open page).
   */
  const personOf = async (req: IncomingMessage): Promise<LanSignIn | null> => {
    const account = await accountNow();
    if (account === null) return null;
    const signIn = await countedSignIn(req, account);
    return signIn?.userId == null ? null : signIn;
  };

  /**
   * `pressed`: the request carries a live sign-in made with the page password (the caller checked it). `person`: that
   * sign-in (`personOf`): its person, and its key (so a person changing their own password keeps this page), named to
   * the engine with this process's mark.
   */
  const proxyHeaders = (req: IncomingMessage, pressed: boolean, person: LanSignIn | null): IncomingHttpHeaders => {
    // Every `x-cuck-*` and X-Forwarded-* the client sent is dropped, but the organisation its device chose
    // (`x-cuck-account`, which grants nothing: ../http/client-ip.ts › ACCOUNT_HEADER).
    const out: IncomingHttpHeaders = Object.fromEntries(
      Object.entries(req.headers).filter(([name]) => crossesForwarder(name)),
    );
    delete out.cookie;
    delete out.authorization;
    delete out.origin;
    out.host = engine.host;
    out.authorization = `Bearer ${options.engineToken}`;
    // The person's press (hub cards, ../auth/person-press.ts): only for a page signed in with the page password. A
    // loopback peer without a session (a script on this machine) and an open page never get it.
    if (pressed) Object.assign(out, personPressHeaders());
    // The client, so the engine counts each browser on its own (it trusts this only from a loopback peer carrying this
    // process's mark; any `x-cuck-*` or X-Forwarded-* the client sent was dropped above): core/http/client-ip.ts.
    Object.assign(out, forwardedFor(req.socket.remoteAddress));
    if (person?.userId != null) Object.assign(out, forwardedPerson(person.userId, person.key));
    return out;
  };

  const readBody = (req: IncomingMessage): Promise<string | null> =>
    new Promise((resolve) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_LOGIN_BODY) {
          resolve(null);
          req.destroy();
        } else chunks.push(chunk);
      });
      req.on('end', () => {
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
      req.on('error', () => {
        resolve(null);
      });
    });

  async function login(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const wantsJson = (req.headers['content-type'] ?? '').includes('application/json');
    const account = await accountNow();
    const fail = (status: number, note: string) => {
      if (wantsJson) {
        res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...SECURITY_HEADERS });
        res.end(JSON.stringify({ error: note }));
      } else {
        res.writeHead(status, {
          'content-type': TYPES['.html'] ?? '',
          'cache-control': 'no-store',
          ...SECURITY_HEADERS,
        });
        res.end(loginPage(options.appName, note, account !== null));
      }
    };
    const origin = req.headers.origin;
    if (origin !== undefined && !originAllowed(origin, req.headers.host)) {
      fail(403, 'Wrong origin.');
      return;
    }
    const peer = req.socket.remoteAddress ?? '?';
    if (lockedOut(peer)) {
      fail(429, 'Too many attempts. Wait a minute.');
      return;
    }
    const raw = await readBody(req);
    if (raw === null) {
      fail(413, 'Request too large.');
      return;
    }
    let password: string;
    let email: string;
    if (wantsJson) {
      try {
        const parsed: unknown = JSON.parse(raw);
        const fields = typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
        password = typeof fields['password'] === 'string' ? fields['password'] : '';
        email = typeof fields['email'] === 'string' ? fields['email'] : '';
      } catch {
        password = '';
        email = '';
      }
    } else {
      const form = new URLSearchParams(raw);
      password = form.get('password') ?? '';
      email = form.get('email') ?? '';
    }
    const sized = password.length > 0 && password.length <= 200;
    let ok: boolean;
    /** Who the sign-in is for (by account). */
    let signer: AdminAccount | null = null;
    if (account !== null) {
      // By account: the email names whose password it is. Left out, it means the admin (the desktop window linked to
      // this server sends only a password); the admin's email, the admin; another, that enabled person (phase 2c,
      // `people`). The password is checked whatever the email, against a stand-in hash when it names nobody, so a
      // wrong email answers in the time a wrong password does (../auth/sign-in.ts, shared with the AutoHUB welcome).
      signer =
        email.trim() === '' || namesAccount(account, email)
          ? account
          : ((await options.people?.byEmail(email)) ?? null);
      ok = await passwordSignsIn(signer, password);
    } else {
      const hash = options.passwordHash();
      ok = hash === null ? true : sized && (await verifyPassword(password, hash));
    }
    if (!ok) {
      failed(peer);
      fail(401, account === null ? 'That password is not right.' : 'That email or password is not right.');
      return;
    }
    succeeded(peer);
    const id = await sessions.create(signer?.userId ?? null);
    const cookie = `${COOKIE}=${id}; HttpOnly;${secure} SameSite=Strict; Path=/; Max-Age=${String(SESSION_MS / 1000)}`;
    if (wantsJson) {
      res.writeHead(204, { 'set-cookie': cookie, 'cache-control': 'no-store', ...SECURITY_HEADERS });
      res.end();
    } else {
      res.writeHead(303, { location: '/', 'set-cookie': cookie, 'cache-control': 'no-store', ...SECURITY_HEADERS });
      res.end();
    }
  }

  /**
   * Whether this request may carry the person's press: a live sign-in that counts now (by account, or with the page's
   * password when it has one). An open page never does.
   */
  const pressed = async (req: IncomingMessage): Promise<boolean> => {
    const account = await accountNow();
    if (account === null && options.passwordHash() === null) return false;
    return signedIn(req, account);
  };

  /**
   * The browser that made the admin at first-run onboarding stays signed in (accounts plan, phase 1): once the engine
   * answers its onboarding with 200, its sign-in becomes the new account's before the answer reaches it, and every
   * other sign-in made with the shared password ends (from now on only the account signs in here).
   */
  const adoptOnboarder = async (key: string): Promise<void> => {
    options.account?.forget?.();
    const account = await accountNow();
    if (account === null) return;
    await sessions.adopt(key, account.userId);
    await sessions.removeAll(key);
  };

  async function proxy(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const onboarding =
      req.method === 'POST' && pathOf(req.url ?? '/') === ONBOARDING_PATH ? await signInOf(req.headers) : null;
    forwardHttp(engine, req, res, proxyHeaders(req, await pressed(req), await personOf(req)), SECURITY_HEADERS, {
      compress: true,
      ...(onboarding === null
        ? {}
        : { onAnswer: (status: number) => (status === 200 ? adoptOnboarder(onboarding.key) : undefined) }),
    });
  }

  async function serveStatic(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const root = options.webRoot;
    const encoding = acceptedEncoding(req.headers['accept-encoding']);
    const send = async (file: string, immutable: boolean): Promise<void> => {
      const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
      const compressible = isCompressible(type);
      const headers = {
        'content-type': type,
        'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        ...(compressible ? { vary: 'accept-encoding' } : {}),
        ...options.pageHeaders?.(options.previewOrigin?.() ?? null),
        ...SECURITY_HEADERS,
      };
      if (extname(file).toLowerCase() === '.html') {
        // The app's page: marked as served by the engine, so its API worker calls this origin (L.17).
        const body = Buffer.from(markEnginePage(readFileSync(file, 'utf8')));
        // One strong validator per representation: the encoding is part of it, so a cache never revalidates the
        // Brotli page against the gzip one. So is the page's policy: a policy that changed (another preview origin)
        // is never kept by a 304 on a cached copy.
        const policy = Object.entries(headers).find(([name]) => name.toLowerCase() === 'content-security-policy');
        const hash = createHash('sha256')
          .update(body)
          .update(`\n${policy?.[1] ?? ''}`)
          .digest('base64url')
          .slice(0, 27);
        const etag = `"${hash}${encoding === null ? '' : `-${encoding === 'br' ? 'br' : 'gz'}`}"`;
        const presented = (req.headers['if-none-match'] ?? '').split(',').map((tag) => tag.trim());
        if (presented.includes(etag)) {
          res.writeHead(304, { ...headers, etag });
          res.end();
          return;
        }
        const out = encoding === null ? body : await compressBuffer(body, encoding, 5);
        res.writeHead(200, {
          ...headers,
          etag,
          'content-length': String(out.byteLength),
          ...(encoding === null ? {} : { 'content-encoding': encoding }),
        });
        res.end(req.method === 'HEAD' ? undefined : out);
        return;
      }
      const packed = compressible && encoding !== null ? await compressedFile(file, statSync(file), encoding) : null;
      if (packed !== null && encoding !== null) {
        res.writeHead(200, { ...headers, 'content-encoding': encoding, 'content-length': String(packed.byteLength) });
        res.end(req.method === 'HEAD' ? undefined : packed);
        return;
      }
      res.writeHead(200, headers);
      if (req.method === 'HEAD') res.end();
      else createReadStream(file).pipe(res);
    };
    if (root === undefined) {
      res.writeHead(404, { 'content-type': TYPES['.html'] ?? '', ...SECURITY_HEADERS });
      res.end('<!doctype html><meta charset="utf-8"><p>The web page is not bundled with this build.</p>');
      return;
    }
    const pathname = pathOf(req.url ?? '/');
    if (pathname === null) {
      res.writeHead(400).end();
      return;
    }
    const target = normalize(join(root, pathname));
    const inside = target === root || target.startsWith(root.endsWith(sep) ? root : root + sep);
    const isFile = (p: string) => {
      try {
        return statSync(p).isFile();
      } catch {
        return false;
      }
    };
    if (inside && isFile(target)) {
      await send(target, pathname.startsWith('/assets/'));
      return;
    }
    // A path with an extension that does not exist is a real 404; anything else is a client-side route.
    if (extname(pathname) !== '' || !isFile(join(root, 'index.html'))) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      return;
    }
    await send(join(root, 'index.html'), false);
  }

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = req.url ?? '/';
    if (options.thisComputerOnly === true && !fromThisPage(req)) {
      res.writeHead(403, { 'content-type': 'text/plain', ...SECURITY_HEADERS }).end('Forbidden');
      return;
    }
    // The deploy runner's anonymous routes (D.7): a build id, a readiness bit, its alerts (health-routes.ts).
    if (
      await answerHealthRoute(req, res, {
        engine,
        engineToken: options.engineToken,
        buildId: options.buildId ?? null,
        headers: SECURITY_HEADERS,
      })
    )
      return;
    // The sign-in form renders for whoever asks (the runner's page check): it holds no data.
    if ((req.method === 'GET' || req.method === 'HEAD') && pathOf(url) === LOGIN_PATH) {
      res.writeHead(200, { 'content-type': TYPES['.html'] ?? '', 'cache-control': 'no-store', ...SECURITY_HEADERS });
      res.end(req.method === 'HEAD' ? undefined : loginPage(options.appName, null, (await accountNow()) !== null));
      return;
    }
    if (req.method === 'POST' && url.split('?')[0] === LOGIN_PATH) {
      login(req, res).catch(() => {
        // Whatever went wrong in one sign-in must never take the engine down with it.
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      return;
    }
    if (req.method === 'POST' && url.split('?')[0] === PASSWORD_PATH) {
      const change = options.changePassword;
      if (change === undefined) {
        res.writeHead(404, { 'content-type': 'text/plain', ...SECURITY_HEADERS }).end('Not found');
        return;
      }
      changePagePassword(req, res, {
        // By account (after onboarding) the change is the admin account's password, and only the admin's own sign-in
        // may ask (another person changes their own password in the app: POST /v1/directory/me/password).
        passwordSet: async () => (await accountNow()) !== null || options.passwordHash() !== null,
        sessionOf: async (request) => {
          const account = await accountNow();
          return account === null || (await signedInAsAccount(request, account)) ? sessionOf(request.headers) : null;
        },
        readBody,
        lockedOut,
        failed,
        succeeded,
        change,
        revokeOthers: (keep) => sessions.removeAll(keep),
        headers: SECURITY_HEADERS,
      }).catch(() => {
        // Whatever went wrong in one change must never take the engine down with it.
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
      return;
    }
    if (req.method === 'POST' && url.split('?')[0] === LOGOUT_PATH) {
      const id = cookieOf(req.headers);
      if (id !== null) await sessions.remove(id);
      res.writeHead(204, {
        'set-cookie': `${COOKIE}=; HttpOnly;${secure} SameSite=Strict; Path=/; Max-Age=0`,
        ...SECURITY_HEADERS,
      });
      res.end();
      return;
    }
    if (!(await allowed(req))) {
      const html = (req.headers.accept ?? '').includes('text/html') && req.method === 'GET';
      res.writeHead(401, {
        'content-type': html ? (TYPES['.html'] ?? '') : 'application/json',
        'cache-control': 'no-store',
        ...SECURITY_HEADERS,
      });
      res.end(
        html
          ? loginPage(options.appName, null, (await accountNow()) !== null)
          : JSON.stringify({ error: 'password-required' }),
      );
      return;
    }
    if (isControlPath(url)) {
      res.writeHead(403, { 'content-type': 'application/json', ...SECURITY_HEADERS });
      res.end(JSON.stringify({ error: 'local-only' }));
      return;
    }
    const path = pathOf(url);
    if (path !== null && isPreviewRoute(path)) {
      // Previews run on their own origin (preview.ts): the page's origin only points there.
      const origin = options.previewOrigin?.() ?? null;
      if (origin === null) res.writeHead(404, { 'content-type': 'text/plain', ...SECURITY_HEADERS }).end('Not found');
      else res.writeHead(307, { location: origin + url, 'cache-control': 'no-store', ...SECURITY_HEADERS }).end();
      return;
    }
    if (/^\/v1(\/|\?|$)/.test(url)) await proxy(req, res);
    else if (req.method === 'GET' || req.method === 'HEAD') await serveStatic(req, res);
    else res.writeHead(405).end();
  };

  // A fault in one request must never take the engine (this process) down with it.
  const guarded = (req: IncomingMessage, res: ServerResponse): void => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  };
  const secureServer =
    options.tls === undefined
      ? null
      : createHttpsServer(
          { cert: options.tls.certificate, key: options.tls.privateKey, minVersion: 'TLSv1.2' },
          guarded,
        );
  // A failed handshake (a scanner, a phone that declined the certificate) is that connection's business only.
  secureServer?.on('tlsClientError', () => undefined);
  const server: Server = secureServer ?? createServer(guarded);
  const front = secureServer === null ? null : createTlsListener(secureServer);

  const upgrade = async (req: IncomingMessage, socket: Socket, head: Buffer): Promise<void> => {
    const url = req.url ?? '/';
    if (options.thisComputerOnly === true && !fromThisPage(req)) {
      refuseUpgrade(socket, '403 Forbidden');
      return;
    }
    if (isControlPath(url) || !/^\/v1(\/|\?|$)/.test(url) || !(await allowed(req))) {
      refuseUpgrade(socket, '401 Unauthorized');
      return;
    }
    forwardUpgrade(engine, req, socket, head, proxyHeaders(req, await pressed(req), await personOf(req)));
  };
  server.on('upgrade', (req: IncomingMessage, socket: Socket, head: Buffer) => {
    upgrade(req, socket, head).catch(() => {
      socket.destroy();
    });
  });

  return {
    listen(host, port) {
      if (front !== null) return front.listen(host, port);
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen({ host, port }, () => {
          server.off('error', reject);
          const address = server.address();
          resolve(typeof address === 'object' && address !== null ? address.port : port);
        });
      });
    },
    close() {
      if (front !== null) return front.close();
      return new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      });
    },
  };
}
