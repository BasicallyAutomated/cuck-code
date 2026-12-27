/// <reference types="node" />
/** Backlog preview-file-server-holds-nfs-handles: the engine's preview routes must not keep a served file open. */
import { mkdtempSync, readdirSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { streamFile } from './module.ts';

const openOn = (file: string): number =>
  readdirSync('/proc/self/fd').filter((fd) => {
    try {
      return readlinkSync(`/proc/self/fd/${fd}`).startsWith(file);
    } catch {
      return false;
    }
  }).length;

describe('streamFile', () => {
  it('holds no descriptor on the file after the client drops mid-transfer', async () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'sf-')));
    const file = path.join(root, 'big.bin');
    writeFileSync(file, Buffer.alloc(64 * 1024 * 1024, 1));
    const server = createServer((_req, res) => {
      res.writeHead(200);
      streamFile(file, res);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      await new Promise<void>((resolve) => {
        const req = request({ host: '127.0.0.1', port: (server.address() as AddressInfo).port }, (res) => {
          res.once('data', () => {
            req.destroy();
            resolve();
          });
        });
        req.on('error', () => undefined);
        req.end();
      });
      const until = Date.now() + 3000;
      while (openOn(file) > 0 && Date.now() < until) await new Promise((r) => setImmediate(r));
      expect(openOn(file)).toBe(0);
    } finally {
      server.close();
      server.closeAllConnections();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
