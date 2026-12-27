/**
 * copy_files into an AutoHUB agent reached only by its SSH ("through this app"), over a stand-in hub whose commands a
 * real `sh` runs here (2026-12-01: 6–7 files of 6–7 KB took 31–41 s, one command and one lease per step, and copies
 * failed half way with "AutoHUB did not run the command (lease-closed)"). Proven:
 *
 *  - a folder of 50 small files is a handful of commands (not one per file), every one under the hub's 8000-character
 *    cap, on ONE lease, ended with the copy; a hub that closes the third lease it grants does not break it;
 *  - every file's SHA-256 equal at the destination, node_modules left out, the executable bit kept, a stale file
 *    replaced, a file only the destination has left alone, no staging left behind;
 *  - asking again sends nothing (one command); a copy cut off between pieces resumes without sending them again;
 *  - negative control: bytes that do not hash to the source's never take the name (that file goes one by one).
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { APP_LINK_MAX_SSH_COMMAND } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import { copyFiles, type FileHost } from '../../../../packages/agent-runtime/src/tools/machines/copy.ts';
import type { MachineCommands } from '../commands.ts';
import { MachineRefusal } from '../refusal.ts';
import type { MachinesService } from '../service.ts';
import { machinesToolPort } from '../tool-port.ts';
import { localFileHost } from './local.ts';

let base: string;
beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'cc-bulk-'));
});
afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function sh(command: string): { exitCode: number; output: string; truncated: boolean } {
  try {
    return { exitCode: 0, output: execFileSync('sh', ['-c', command], { encoding: 'utf8' }), truncated: false };
  } catch (error) {
    const failed = error as { status: number | null; stdout: string };
    return { exitCode: failed.status ?? 1, output: failed.stdout, truncated: false };
  }
}

/** A stand-in AutoHUB: every command a real `sh`; `closesLease`: the lease it closes (the Nth granted) before it runs. */
function standInHub(options: { readonly closesLease?: number; readonly cutAfter?: number } = {}) {
  const seen = { leases: 0, closed: 0, commands: [] as string[] };
  const ran = (lease: number, command: string) => {
    if (options.cutAfter !== undefined && seen.commands.length >= options.cutAfter)
      throw new MachineRefusal('offline', 'the link to AutoHUB dropped');
    seen.commands.push(command);
    if (command.length > APP_LINK_MAX_SSH_COMMAND) throw new MachineRefusal('offline', 'AutoHUB did not answer.');
    if (lease === options.closesLease)
      throw new MachineRefusal('forbidden', 'AutoHUB did not run the command (lease-closed).');
    return sh(command);
  };
  const commands = {
    shellCommand: (_actor: unknown, _machineId: string, command: string) => {
      seen.leases += 1;
      const lease = seen.leases;
      return Promise.resolve().then(() => ({ ran: true, ...ran(lease, command), ms: 1, error: null }));
    },
    openShell: () => {
      seen.leases += 1;
      const lease = seen.leases;
      return Promise.resolve({
        run: (command: string) => Promise.resolve().then(() => ran(lease, command)),
        close: () => {
          seen.closed += 1;
          return Promise.resolve();
        },
      });
    },
  } as unknown as MachineCommands;
  const service = {
    listWithLevels: () =>
      Promise.resolve([
        {
          machine: {
            id: 'hub-a',
            name: 'buildhost',
            ownerId: 'u1',
            revokedAt: null,
            os: 'linux',
            arch: 'x64',
            workerEnabled: true,
            gpu: null,
            lastSeenAt: new Date(0),
            sandboxes: false,
          },
          level: { level: 'full' },
        },
      ]),
    isConnected: () => true,
    ssh: undefined,
  } as unknown as MachinesService;
  const port = machinesToolPort(service, 'u1', commands, () => ({ routes: ['ssh'] }));
  const open = async (path: string): Promise<{ host: FileHost; path: string }> => {
    const opened = await port.files?.(
      { id: 's-1', parentId: null } as never,
      { kind: 'machine', machineId: 'hub-a', path, write: true },
      { signal: new AbortController().signal },
    );
    if (opened?.ok !== true) throw new Error(`no file host: ${JSON.stringify(opened)}`);
    return opened;
  };
  return { seen, open };
}

async function writeTree(root: string, files: ReadonlyMap<string, Uint8Array>): Promise<void> {
  for (const [path, bytes] of files) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), bytes);
  }
}

async function copyInto(
  hub: ReturnType<typeof standInHub>,
  source: FileHost,
  dest: string,
): Promise<Awaited<ReturnType<typeof copyFiles>>> {
  const target = await hub.open(dest);
  try {
    return await copyFiles(source, 'app', target.host, target.path, { signal: new AbortController().signal });
  } finally {
    await target.host.close();
  }
}

describe('copy_files through this app into an agent reached by its SSH', () => {
  it('50 small files: a handful of commands on one lease, every file checked', async () => {
    const src = join(base, 'small-src');
    const files = new Map<string, Uint8Array>();
    for (let n = 0; n < 50; n += 1)
      files.set(`app/dir${String(n % 5)}/file ${String(n)}.txt`, Buffer.from(`line ${String(n)}\n`.repeat(40)));
    files.set('app/bin/run.sh', Buffer.from('#!/bin/sh\necho run\n'));
    await writeTree(src, files);
    await writeTree(src, new Map([['app/node_modules/x/index.js', Buffer.from('left out')]]));
    await chmod(join(src, 'app/bin/run.sh'), 0o755);
    const dest = join(base, 'small-dest', 'app');
    await writeTree(
      dest,
      new Map([
        ['dir0/file 0.txt', Buffer.from('stale')],
        ['mine.txt', Buffer.from('keep')],
      ]),
    );

    const hub = standInHub({ closesLease: 3 });
    const report = await copyInto(hub, localFileHost(src), dest);
    expect(report).toMatchObject({ files: 51, failed: [], verified: true, alreadyThere: 0 });
    expect(hub.seen.leases).toBe(1);
    expect(hub.seen.closed).toBe(1);
    expect(hub.seen.commands.length).toBeLessThanOrEqual(4);
    for (const command of hub.seen.commands) expect(command.length).toBeLessThanOrEqual(APP_LINK_MAX_SSH_COMMAND);
    for (const [path, bytes] of files) expect(sha(await readFile(join(base, 'small-dest', path)))).toBe(sha(bytes));
    expect((await stat(join(dest, 'bin/run.sh'))).mode & 0o111).not.toBe(0);
    expect(await readFile(join(dest, 'mine.txt'), 'utf8')).toBe('keep');
    expect((await readdir(dest)).filter((name) => name.startsWith('.cuck-copy') || name === 'node_modules')).toEqual(
      [],
    );

    const again = standInHub();
    const second = await copyInto(again, localFileHost(src), dest);
    expect(second).toMatchObject({ files: 51, alreadyThere: 51, bytesSent: 0, failed: [] });
    expect(again.seen.commands.length).toBe(1);
  });

  it('a copy cut off between pieces resumes without sending them again', async () => {
    const src = join(base, 'cut-src');
    const files = new Map<string, Uint8Array>();
    for (let n = 0; n < 6; n += 1) files.set(`app/blob${String(n)}.bin`, randomBytes(6000));
    await writeTree(src, files);
    const dest = join(base, 'cut-dest', 'app');

    const cut = standInHub({ cutAfter: 4 });
    await copyInto(cut, localFileHost(src), dest).catch(() => undefined);
    const pieces = (commands: readonly string[]) => commands.filter((command) => / > \S+\/t\d{6} && mv/.test(command));
    const sentBefore = pieces(cut.seen.commands).length;
    expect(sentBefore).toBeGreaterThan(0);

    const resumed = standInHub();
    const report = await copyInto(resumed, localFileHost(src), dest);
    expect(report).toMatchObject({ failed: [], verified: true, resumed: 6 });
    expect(resumed.seen.leases).toBe(1);
    for (const [path, bytes] of files) expect(sha(await readFile(join(base, 'cut-dest', path)))).toBe(sha(bytes));

    // The same copy uncut, into a new folder: the resumed one sent only the pieces the cut one had not.
    const whole = standInHub();
    await copyInto(whole, localFileHost(src), join(base, 'whole-dest', 'app'));
    expect(pieces(resumed.seen.commands).length).toBe(pieces(whole.seen.commands).length - sentBefore);
  });

  it('negative control: bytes that do not hash to the source’s never take the name', async () => {
    const src = join(base, 'flip-src');
    const files = new Map<string, Uint8Array>([
      ['app/a.txt', Buffer.from('alpha\n'.repeat(30))],
      ['app/b.txt', Buffer.from('bravo\n'.repeat(30))],
    ]);
    await writeTree(src, files);
    const local = localFileHost(src);
    let flips = 1;
    const flipping: FileHost = {
      ...local,
      async read(path, offset, length, signal) {
        const bytes = Buffer.from(await local.read(path, offset, length, signal));
        if (path.endsWith('a.txt') && flips > 0) {
          flips -= 1;
          bytes[0] = (bytes[0] ?? 0) ^ 0xff;
        }
        return bytes;
      },
    };
    const dest = join(base, 'flip-dest', 'app');
    const hub = standInHub();
    const report = await copyInto(hub, flipping, dest);
    expect(report).toMatchObject({ failed: [], verified: true });
    expect(hub.seen.commands.some((command) => command.includes('a.txt.cuck-part'))).toBe(true);
    for (const [path, bytes] of files) expect(sha(await readFile(join(base, 'flip-dest', path)))).toBe(sha(bytes));
  });
});
