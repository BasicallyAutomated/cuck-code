/**
 * Forwarding a request to the engine on loopback (L.17): the one copy the LAN page's two listeners share, the page
 * itself (gateway.ts) and its preview origin (preview.ts). The caller decides the headers; this only moves bytes.
 */
import {
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type OutgoingHttpHeaders,
  type ServerResponse,
} from 'node:http';
import { connect, type Socket } from 'node:net';
import { pipeline, type Duplex } from 'node:stream';
import { acceptedEncoding, compressStream, shouldCompressAnswer } from './compress.ts';

/**
 * Proxies one HTTP request; the engine's `Set-Cookie` never reaches the browser (the LAN page keeps its own). With
 * `compress`, a JSON answer over 1 kB is compressed on its way (./compress.ts; never an event stream).
 */
export function forwardHttp(
  engine: URL,
  req: IncomingMessage,
  res: ServerResponse,
  headers: IncomingHttpHeaders,
  extra: OutgoingHttpHeaders,
  options: {
    readonly compress?: boolean;
    /**
     * Told the engine's status as its answer arrives; a promise holds the answer back until it settles (the browser
     * then sees nothing of the answer before what the gateway does about it is done).
     */
    readonly onAnswer?: (status: number) => Promise<void> | void;
  } = {},
): void {
  const encoding = options.compress === true ? acceptedEncoding(req.headers['accept-encoding']) : null;
  /** Passes the engine's answer on to the browser (compressed when asked), without its cookies. */
  const pass = (answer: IncomingMessage): void => {
    const out = { ...answer.headers };
    delete out['set-cookie'];
    if (encoding !== null && req.method !== 'HEAD' && shouldCompressAnswer(answer.headers)) {
      delete out['content-length'];
      res.writeHead(answer.statusCode ?? 502, {
        ...out,
        'content-encoding': encoding,
        vary: 'accept-encoding',
        ...extra,
      });
      // pipeline: an answer that aborts midway destroys the compressor and the browser's response with it.
      pipeline(answer, compressStream(encoding), res, () => undefined);
      return;
    }
    res.writeHead(answer.statusCode ?? 502, { ...out, ...extra });
    answer.pipe(res);
  };
  const upstream = httpRequest(
    { host: engine.hostname, port: engine.port, method: req.method, path: req.url, headers },
    (answer) => {
      const waiting = options.onAnswer?.(answer.statusCode ?? 502);
      if (waiting === undefined) pass(answer);
      else {
        const go = () => {
          pass(answer);
        };
        waiting.then(go, go);
      }
    },
  );
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'engine-unavailable' }));
  });
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

/** Proxies a WebSocket upgrade: the request line and `headers` are written to the engine, then both ways are piped. */
export function forwardUpgrade(
  engine: URL,
  req: IncomingMessage,
  socket: Socket,
  head: Buffer,
  headers: IncomingHttpHeaders,
): void {
  const upstream = connect(Number(engine.port), engine.hostname, () => {
    let text = `${req.method ?? 'GET'} ${req.url ?? '/'} HTTP/1.1\r\n`;
    for (const [name, value] of Object.entries(headers)) {
      for (const v of Array.isArray(value) ? value : [value]) if (v !== undefined) text += `${name}: ${v}\r\n`;
    }
    upstream.write(`${text}\r\n`);
    if (head.length > 0) upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
  socket.on('close', () => upstream.destroy());
}

/** Refuses an upgrade with a bare status line. */
export function refuseUpgrade(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}
