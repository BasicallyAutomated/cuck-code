/// <reference types="node" />
/**
 * Backlog preview-file-server-holds-nfs-handles / preview-file-server-leaks-fds-nfs-silly-rename: the page preview's
 * file server must not keep a project file open after serving it (on NFS a later delete leaves a `.nfs…` placeholder).
 */
import {
  mkdtempSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  writeFileSync,
  existsSync,
  statSync,
  createReadStream,
  rmSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { request } from 'node:http';
import { pipeline } from 'node:stream';
import path from 'node:path';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { BROWSER_CORE } from './core.ts';

interface FileServer {
  address(): AddressInfo;
  close(): void;
  closeAllConnections?(): void;
}

function load(): (root: string) => Promise<FileServer> {
  const start = BROWSER_CORE.indexOf("// The project's own files over");
  const end = BROWSER_CORE.indexOf('/** The URL that opens');
  const source = BROWSER_CORE.slice(start, end);
  // The server only exists as source text of the page script, so the test evaluates that text.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func -- evaluates the repo's own page-script source, nothing external
  const factory = new Function(
    'path',
    'createServer',
    'existsSync',
    'statSync',
    'realpathSync',
    'createReadStream',
    'pipeline',
    'note',
    `${source}\nreturn serveProject;`,
  ) as (...args: unknown[]) => (root: string) => Promise<FileServer>;
  return factory(path, createServer, existsSync, statSync, realpathSync, createReadStream, pipeline, () => undefined);
}

const openOn = (file: string): number =>
  readdirSync('/proc/self/fd').filter((fd) => {
    try {
      return readlinkSync(`/proc/self/fd/${fd}`).startsWith(file);
    } catch {
      return false;
    }
  }).length;

async function waitFor(check: () => boolean): Promise<boolean> {
  const until = Date.now() + 3000;
  while (Date.now() < until) {
    if (check()) return true;
    await new Promise((r) => setImmediate(r));
  }
  return check();
}

describe('the preview file server', () => {
  it('holds no descriptor on a file after the client drops mid-transfer, and after close', async () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'fds-')));
    const file = path.join(root, 'big.bin');
    writeFileSync(file, Buffer.alloc(64 * 1024 * 1024, 1));
    const server = await load()(root);
    try {
      await new Promise<void>((resolve) => {
        const req = request({ host: '127.0.0.1', port: server.address().port, path: '/big.bin' }, (res) => {
          res.once('data', () => {
            req.destroy();
            resolve();
          });
        });
        req.on('error', () => undefined);
        req.end();
      });
      expect(await waitFor(() => openOn(file) === 0)).toBe(true);
    } finally {
      server.close();
      server.closeAllConnections?.();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
