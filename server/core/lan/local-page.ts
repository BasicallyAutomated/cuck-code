/**
 * The rule of a page that is for this computer's own browser only (`cuck open`): it asks for no password and its
 * gateway adds the engine's launch token to what it forwards, so being on this computer is not enough. A web site the
 * person visits also runs here, in the same browser. A request is let through only when it names this very page:
 *
 *  - `Host` is a loopback name on the port it came in on. A site whose name was pointed at 127.0.0.1 (DNS rebinding)
 *    still sends its own name;
 *  - `Origin`, when there is one, is this page's. A site's, and the `null` of a sandboxed preview, are refused;
 *  - `Sec-Fetch-Site`, which every current browser sends, says the page itself or the person (the address bar, a
 *    link). The preview origin is the same site on another port, so `same-site` is refused too. A link followed from
 *    another site may open the page, and only that: a top-level GET.
 *
 * A program without a browser's headers (curl) gets through: it already runs as the person.
 */
import type { IncomingMessage } from 'node:http';

const LOOPBACK_NAMES = ['127.0.0.1', 'localhost'];

export function fromThisPage(req: Pick<IncomingMessage, 'headers' | 'method' | 'socket'>): boolean {
  const { host, origin } = req.headers;
  const port = String(req.socket.localPort ?? '');
  if (host === undefined || !LOOPBACK_NAMES.some((name) => host.toLowerCase() === `${name}:${port}`)) return false;
  if (origin !== undefined && origin !== `http://${host.toLowerCase()}`) return false;
  const site = req.headers['sec-fetch-site'];
  if (site === undefined || site === 'same-origin' || site === 'none') return true;
  return (
    req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document'
  );
}
