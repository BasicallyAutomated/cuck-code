/**
 * A real smart-HTTP git server for verify-lanes' push checks (A2b.10): `git http-backend` behind Basic auth on
 * 127.0.0.1, over a bare repository. The password a client presents is handed to the repository's hooks as
 * `CC_SEEN`, and its pre-receive hook PRINTS it (`remote: seen …`): so a credential that reached the server comes
 * back in git's output, and the push's scrubbing is checked against a real leak, not an imagined one.
 */
import { spawn } from 'node:child_process';
import { chmod, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { ENV, git } from './lanes-fixture.ts';

export interface GitHttpServer {
  /** The bare repository's URL (`http://127.0.0.1:<port>/remote.git`). */
  readonly url: string;
  readonly bare: string;
  /** Every Authorization password presented, in order. */
  readonly seen: string[];
  close(): Promise<void>;
}

const HOOK = '#!/bin/sh\necho "seen $CC_SEEN"\ncat >/dev/null\nexit 0\n';

function body(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    request.on('error', reject);
  });
}

function cgi(response: ServerResponse, output: Buffer): void {
  const split = output.indexOf('\r\n\r\n');
  const head = output.subarray(0, split).toString('utf8').split('\r\n');
  let status = 200;
  for (const line of head) {
    const colon = line.indexOf(':');
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (name.toLowerCase() === 'status') status = Number(value.split(' ')[0]);
    else if (name !== '') response.setHeader(name, value);
  }
  response.statusCode = status;
  response.end(output.subarray(split + 4));
}

/** Starts the server over a new bare repository under `dir`; `password` is the one it accepts. */
export async function startGitHttpServer(dir: string, password: string): Promise<GitHttpServer> {
  const bare = path.join(dir, 'remote.git');
  git(dir, 'init', '-q', '--bare', bare);
  await writeFile(path.join(bare, 'hooks', 'pre-receive'), HOOK);
  await chmod(path.join(bare, 'hooks', 'pre-receive'), 0o755);
  const seen: string[] = [];
  const server = createServer((request, response) => {
    void (async () => {
      const auth = request.headers.authorization ?? '';
      const decoded = auth.startsWith('Basic ') ? Buffer.from(auth.slice(6), 'base64').toString('utf8') : '';
      const colon = decoded.indexOf(':');
      const user = colon < 0 ? '' : decoded.slice(0, colon);
      const presented = colon < 0 ? '' : decoded.slice(colon + 1);
      if (decoded !== '') seen.push(presented);
      if (presented !== password) {
        response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="git"' }).end('no');
        return;
      }
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      const input = await body(request);
      const child = spawn('git', ['http-backend'], {
        env: {
          ...ENV,
          GIT_PROJECT_ROOT: dir,
          GIT_HTTP_EXPORT_ALL: '1',
          PATH_INFO: url.pathname,
          QUERY_STRING: url.search.slice(1),
          REQUEST_METHOD: request.method ?? 'GET',
          CONTENT_TYPE: request.headers['content-type'] ?? '',
          CONTENT_LENGTH: String(input.length),
          HTTP_CONTENT_ENCODING: request.headers['content-encoding'] ?? '',
          GIT_PROTOCOL: String(request.headers['git-protocol'] ?? ''),
          REMOTE_USER: user,
          REMOTE_ADDR: '127.0.0.1',
          CC_SEEN: presented,
        },
      });
      const out: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
      child.stdin.end(input);
      child.on('close', () => {
        cgi(response, Buffer.concat(out));
      });
    })().catch(() => response.writeHead(500).end());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}/remote.git`,
    bare,
    seen,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}
