/**
 * The address of a server running this app the desktop app connects to (docs/recipes/connect-the-desktop-app-to-a-server.md):
 * what the person types, made into the one origin the relay talks to. Pure: no I/O.
 *
 * Only `https:` is accepted. The server's page is HTTPS with its own pinned certificate (server/core/lan/tls.ts); a
 * plain-HTTP server would carry the password and the session in clear, and the pin is the only thing that says the
 * server is the one the person checked, so the relay never speaks plain HTTP. A bare `host:port` (how the server's
 * Settings and `cuck serve` print it) gets `https://` in front. A name or an IPv4 address only (no IPv6 literal,
 * which the app's config check refuses too: src-tauri/src/remote.rs `check_url`).
 */

/** Why an address was refused. */
export type ServerAddressError = 'invalid-address' | 'plain-http';

export type ServerAddress =
  { readonly ok: true; readonly url: string } | { readonly ok: false; readonly code: ServerAddressError };

const MAX_LENGTH = 255;

/**
 * `https://host[:port]`, lowercase, with no path, query, fragment or credentials, from what the person typed;
 * `plain-http` for an `http:` address, `invalid-address` for anything else that is not a server's origin.
 */
export function parseServerAddress(text: string): ServerAddress {
  const typed = text.trim();
  if (typed === '' || typed.length > MAX_LENGTH || /[\s\p{Cc}]/u.test(typed))
    return { ok: false, code: 'invalid-address' };
  if (/^http:\/\//i.test(typed)) return { ok: false, code: 'plain-http' };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, code: 'invalid-address' };
  }
  const bare = (url.pathname === '' || url.pathname === '/') && url.search === '' && url.hash === '';
  if (
    url.protocol !== 'https:' ||
    url.hostname === '' ||
    url.hostname.startsWith('[') ||
    url.username !== '' ||
    url.password !== '' ||
    !bare
  ) {
    return { ok: false, code: 'invalid-address' };
  }
  return { ok: true, url: url.origin };
}

/** The `host` the server's gateway sees and checks a sign-in's Origin against (server/core/lan/gateway.ts). */
export const hostOf = (url: string): string => new URL(url).host;
