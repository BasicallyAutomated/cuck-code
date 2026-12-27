/**
 * The declared-host stub (A3.29): a stand-in for an outside service, served on the run's own loopback, so a test that
 * talks to "a server" never reaches a real one. A hermetic run lets loopback through (it is the run's: in a namespace
 * nothing else shares it) and refuses every host it did not declare. `requests` lists what was asked
 * ("POST /v1/auth/device"), in order.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type StubHandler = (req: IncomingMessage, res: ServerResponse) => void;

export interface DeclaredHost {
  /** `http://127.0.0.1:<port>`. */
  readonly origin: string;
  url(pathname: string): string;
  readonly requests: readonly string[];
  close(): Promise<void>;
}

const notFound: StubHandler = (_req, res) => {
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end('{}');
};

export async function declaredHost(handler: StubHandler = notFound): Promise<DeclaredHost> {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(`${req.method ?? ''} ${req.url ?? ''}`);
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${String(port)}`;
  return {
    origin,
    url: (pathname) => new URL(pathname, origin).href,
    requests,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
