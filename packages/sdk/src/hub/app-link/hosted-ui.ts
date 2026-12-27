/**
 * The app's own web UI inside AutoHUB (hub API 2.8, capability `hostedUi`). The hub serves the UI's files from its
 * plugin package (never from the app: a compromised engine must not run script on the hub's origin) and carries only
 * the UI's data: its `/v1` HTTP calls and its realtime socket, as plain HTTP/1.1 inside PAGE tunnels (the 2.4
 * `workerTunnel.*` frames with `kind: 'page'`, ./worker-tunnel.ts), opened by the hub, into the app's page door. The
 * link is the authenticated transport and the hub's plugin is the HTTP client end.
 *
 * What may cross, both sides check (the hub before it opens a request, the app's page door again):
 *  - a request target is a path, optionally a query: `/v1/…` only;
 *  - never the engine's own control routes, `/v1/lan…` and `/v1/app-link…` (any case), except the person's own hub
 *    cards, `/v1/app-link/hub-cards/…`;
 *  - never a path a proxy could read two ways: a `.` or `..` segment, an empty one (`//`), a backslash, an encoded
 *    slash, backslash or dot (`%2f`, `%5c`, `%2e`), a NUL or other control character raw or encoded, a fragment;
 *  - a WebSocket upgrade only to HOSTED_UI_REALTIME_PATH;
 *  - the app's page files are outside `/v1`, so never: the hub has the files.
 *
 * Previews (hub API 2.10, capability `hostedPreviews`): a GET or HEAD of a preview's CAPABILITY path, `/pf/<id>/c/<cap>/…`
 * (the project's files, live), `/pv/<id>/c/<cap>/…` (its dev server) or `/p/<id>/c/<cap>/…` (a published page), may
 * cross too (`hostedPreviewRefusal`, the same path rules). The page door hands it to the engine WITHOUT the launch token
 * or the owner's press, as the app's preview origin does: the capability in the path is the only key. The hub serves the
 * answer only under its own sandbox policy (an opaque origin), never as a page of the hub, and never through the
 * plugin's frame door (which serves the plugin's own files only).
 *
 * Who the page is for (hub API 2.11, HOSTED_VIEWER_LINK_VERSION; 2026-12-04): the hub vouches for the person it
 * signed in with `viewer { subject, name, email }` on the page tunnel's `open` (./worker-tunnel.ts ›
 * AppLinkPageViewer), over the link that is already authenticated, so there is no second sign-in (no OIDC redirect).
 * The app answers that page as the app person the viewer is mapped to; a viewer mapped to nobody yet is offered only
 * the app's welcome (make a new account, or link an existing one by its email and password). A 2.10 hub sends no viewer
 * and the app answers as it did. The hub never sends a viewer on a worker's tunnel, and the app refuses one there.
 *
 * A refusal is answered with the app's own bare error codes (HOSTED_UI_REFUSALS), so the UI's own error states read
 * them. Self-contained like the rest of ./hub: no imports, no Node APIs.
 */

/** The link version from which a page tunnel's `open` may carry `viewer` (see the header). */
export const HOSTED_VIEWER_LINK_VERSION = '2.11';

/** Every path the UI calls starts with this. */
export const HOSTED_UI_API_PREFIX = '/v1/';
/** The one path an upgrade may name: the app's realtime socket (terminals ride it too). */
export const HOSTED_UI_REALTIME_PATH = '/v1/realtime';
/** The longest request target either side forwards. */
export const HOSTED_UI_MAX_TARGET = 4096;

export type HostedUiRefusal = 'malformed' | 'outside-v1' | 'control';

/** How the page door answers each refusal (status, and the app's bare error code). */
export const HOSTED_UI_REFUSALS: Readonly<
  Record<HostedUiRefusal, { readonly status: number; readonly error: string }>
> = {
  malformed: { status: 400, error: 'bad-path' },
  'outside-v1': { status: 404, error: 'not-found' },
  control: { status: 403, error: 'local-only' },
};

// eslint-disable-next-line no-control-regex -- the rule is about control characters: they are what it refuses
const CONTROL = /[\u0000-\u001f\u007f]/;
const ENCODED_BAD = /%(?:2f|5c|2e|0[0-9a-f]|1[0-9a-f]|7f)/i;
// The person's own hub cards (a staged Front Pages publish, a hub approval) are theirs to decide from the hosted UI, so
// `/v1/app-link/hub-cards/…` crosses (2026-11-26: Publish answered 404 inside AutoHUB and did nothing); every other
// app-link route, and `/v1/lan…`, stays the engine's own.
const CONTROL_PATH = /^\/v1\/(?:lan(?:\/|$)|app-link(?:$|\/(?!hub-cards(?:\/|$))))/i;

/**
 * The DECODED path of `target` when it is one a proxy reads only one way, else null (`malformed`): a path (optional
 * query), no fragment, backslash, control byte (raw or encoded), encoded slash, backslash or dot, `.`/`..` or empty
 * segment.
 */
function safePath(target: string): string | null {
  if (target.length === 0 || target.length > HOSTED_UI_MAX_TARGET || !target.startsWith('/')) return null;
  if (CONTROL.test(target) || target.includes('#') || target.includes('\\')) return null;
  const query = target.indexOf('?');
  const path = query === -1 ? target : target.slice(0, query);
  if (ENCODED_BAD.test(path) || target.includes('%00')) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  // Decoding can only have revealed what the checks above already refuse; check the decoded form all the same.
  if (CONTROL.test(decoded) || decoded.includes('\\')) return null;
  const segments = decoded.split('/').slice(1);
  for (const [index, segment] of segments.entries()) {
    if (segment === '.' || segment === '..') return null;
    // An empty segment only as the last one (a trailing slash).
    if (segment === '' && index !== segments.length - 1) return null;
  }
  return decoded;
}

/** Why `target` (a request target as sent: path, optional query) may not cross; null when it may. */
export function hostedUiRefusal(target: string): HostedUiRefusal | null {
  const decoded = safePath(target);
  if (decoded === null) return 'malformed';
  if (!decoded.startsWith(HOSTED_UI_API_PREFIX) || decoded === HOSTED_UI_API_PREFIX) return 'outside-v1';
  if (CONTROL_PATH.test(decoded)) return 'control';
  return null;
}

/** Why an upgrade to `target` may not cross; null when it may (the realtime socket only). */
export function hostedUiUpgradeRefusal(target: string): HostedUiRefusal | null {
  const refusal = hostedUiRefusal(target);
  if (refusal !== null) return refusal;
  const query = target.indexOf('?');
  return (query === -1 ? target : target.slice(0, query)) === HOSTED_UI_REALTIME_PATH ? null : 'outside-v1';
}

/**
 * A preview's capability path (2.10, `hostedPreviews`): `/pf/`, `/pv/` or `/p/`, an id, `c`, a capability, then
 * whatever the page asks for under it (its files, a trailing slash for its entry). Ids and capabilities are the app's
 * own shapes (URL-safe, no dot), so the decoded path is compared, never a prefix of it.
 */
export const HOSTED_PREVIEW_PATH = /^\/(?:pf|pv|p)\/[A-Za-z0-9_-]{1,128}\/c\/[A-Za-z0-9_.-]{1,1100}\/.*$/;

/** The methods a preview request may use through the hub: it is read, never written. */
export const HOSTED_PREVIEW_METHODS: readonly string[] = ['GET', 'HEAD'];

/**
 * Why a preview request (`method`, `target` as sent) may not cross; null when it may. Its path follows the same rules
 * as the UI's (`hostedUiRefusal`'s `malformed`), it is a preview's capability path (`HOSTED_PREVIEW_PATH`, else
 * `outside-v1`, the page door's 404), and it only reads (GET or HEAD, else `control`).
 */
export function hostedPreviewRefusal(method: string, target: string): HostedUiRefusal | null {
  const decoded = safePath(target);
  if (decoded === null) return 'malformed';
  if (!HOSTED_PREVIEW_PATH.test(decoded)) return 'outside-v1';
  return HOSTED_PREVIEW_METHODS.includes(method.toUpperCase()) ? null : 'control';
}
