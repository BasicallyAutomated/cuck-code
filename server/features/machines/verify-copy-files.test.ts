/**
 * copy_files' engine over the real pieces (packages/agent-runtime/src/tools/machines/copy.ts): the project side on
 * this disk (./files/local.ts) and stand-in machines that are REAL Node tool hosts over their own folders, reached
 * through the same `cmd.run` and `fs.read` calls a lease carries (./files/remote.ts). Proven:
 *
 *  - project → machine, machine → project and machine A → machine B (through this app), every file's SHA-256 equal on
 *    both ends, node_modules and .git left out, the executable bit kept;
 *  - a copy cut off half way (Stop) resumes from the partial the next time, sending less than the whole;
 *  - a re-run of a finished copy sends nothing ("already there");
 *  - negative controls: a byte flipped on the way is caught by the hash and never takes the file's name; a
 *    destination host that refuses commands (Plan) writes nothing and the copy fails.
 */
import { createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNodeToolHost, type NodeToolHost } from '../../../packages/tool-host/src/node/index.ts';
import { copyFiles, type FileHost } from '../../../packages/agent-runtime/src/tools/machines/copy.ts';
import { localFileHost } from './files/local.ts';
import { toolFileHost, type FileHostCall } from './files/remote.ts';

let base: string;
const hosts: NodeToolHost[] = [];

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

async function machine(
  name: string,
  options: { readonly mode?: 'bypass' | 'plan'; readonly tamper?: (input: Record<string, unknown>) => void } = {},
): Promise<{ readonly root: string; readonly host: FileHost; readonly calls: { appends: number } }> {
  const root = join(base, name);
  await mkdir(root, { recursive: true });
  const tool = await createNodeToolHost({
    root,
    env: process.env,
    permissions: { mode: options.mode ?? 'bypass', allowBypass: true },
    git: false,
    lsp: false,
    enforce: false,
  });
  hosts.push(tool);
  const calls = { appends: 0 };
  const call: FileHostCall = async (name, input, signal) => {
    const copy = { ...input };
    if (name === 'cmd.run' && typeof copy['stdin'] === 'string') {
      calls.appends += 1;
      options.tamper?.(copy);
    }
    const result = await tool.call({ id: randomBytes(6).toString('hex'), tool: name, input: copy }, { signal });
    return result.ok
      ? { ok: true, output: result.output }
      : { ok: false, message: result.error.message, code: result.error.code };
  };
  return {
    root,
    host: toolFileHost(call, { label: name, platform: process.platform, close: () => Promise.resolve() }),
    calls,
  };
}

/** A small tree: text, a 3 MiB binary (several chunks), an executable, and what is always left out. */
async function tree(root: string): Promise<Map<string, string>> {
  const files = new Map<string, Uint8Array>([
    ['app/readme.md', Buffer.from('# hello\n')],
    ['app/data/blob.bin', randomBytes(3 * 1024 * 1024 + 123)],
    ['app/bin/run.sh', Buffer.from('#!/bin/sh\necho run\n')],
    ['app/empty.txt', new Uint8Array(0)],
    ['app/node_modules/x/index.js', Buffer.from('left out')],
    ['app/.git/HEAD', Buffer.from('ref: refs/heads/main\n')],
  ]);
  const hashes = new Map<string, string>();
  for (const [path, bytes] of files) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), bytes);
    if (!path.includes('node_modules') && !path.includes('.git')) hashes.set(path.replace(/^app\//, ''), sha(bytes));
  }
  await chmod(join(root, 'app/bin/run.sh'), 0o755);
  return hashes;
}

async function expectTree(root: string, hashes: Map<string, string>): Promise<void> {
  for (const [path, hash] of hashes) expect(sha(await readFile(join(root, path))), path).toBe(hash);
  await expect(stat(join(root, 'node_modules'))).rejects.toThrow();
  await expect(stat(join(root, '.git'))).rejects.toThrow();
  expect((await stat(join(root, 'bin/run.sh'))).mode & 0o111).not.toBe(0);
}

const run = (signal?: AbortSignal) => ({ signal: signal ?? new AbortController().signal });

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'cc-copy-files-'));
});
afterAll(async () => {
  await Promise.all(hosts.map((host) => host.dispose()));
  await rm(base, { recursive: true, force: true });
});

describe('copy_files through this app', () => {
  it('project → machine → project, every file checked', async () => {
    const project = join(base, 'project');
    await mkdir(project, { recursive: true });
    const hashes = await tree(project);
    const a = await machine('a');
    const there = await copyFiles(localFileHost(project), 'app', a.host, 'srv/app', run());
    expect(there).toMatchObject({ kind: 'dir', files: 4, verified: true, failed: [], alreadyThere: 0 });
    await expectTree(join(a.root, 'srv/app'), hashes);
    const back = await copyFiles(a.host, 'srv/app', localFileHost(project), 'back', run());
    expect(back).toMatchObject({ files: 4, verified: true, failed: [] });
    await expectTree(join(project, 'back'), hashes);
    // A finished copy asked again crosses nothing.
    const again = await copyFiles(localFileHost(project), 'app', a.host, 'srv/app', run());
    expect(again).toMatchObject({ alreadyThere: 4, bytesSent: 0 });
  });

  it('machine A → machine B through this app, one file too', async () => {
    const a = await machine('a2');
    const b = await machine('b2');
    const hashes = await tree(a.root);
    const report = await copyFiles(a.host, 'app', b.host, 'deep/new/app', run());
    expect(report).toMatchObject({ files: 4, verified: true, failed: [] });
    await expectTree(join(b.root, 'deep/new/app'), hashes);
    const one = await copyFiles(a.host, 'app/data/blob.bin', b.host, 'blob.copy', run());
    expect(one).toMatchObject({ kind: 'file', files: 1, verified: true });
    expect(sha(await readFile(join(b.root, 'blob.copy')))).toBe(hashes.get('data/blob.bin'));
  });

  it('resumes a copy cut off half way, sending less than the whole', async () => {
    const a = await machine('a3');
    let stop: AbortController | null = new AbortController();
    const b = await machine('b3', {
      tamper: () => {
        // Stop as the third chunk of the blob is sent (its first two, 1 MiB, are on B: run.sh was append 1).
        if (stop !== null && b.calls.appends >= 4) stop.abort();
      },
    });
    const hashes = await tree(a.root);
    const first = stop.signal;
    await expect(copyFiles(a.host, 'app', b.host, 'app', run(first))).rejects.toThrow();
    stop = null;
    const total = [...hashes.keys()].length;
    const second = await copyFiles(a.host, 'app', b.host, 'app', run());
    expect(second).toMatchObject({ files: total, verified: true, failed: [] });
    expect(second.resumed).toBe(1);
    // At least the chunks sent before the stop were not sent again (a broken resume sends the whole blob).
    expect(second.bytesSent).toBeLessThanOrEqual(second.bytes - 1024 * 1024);
    await expectTree(join(b.root, 'app'), hashes);
    await expect(stat(join(b.root, 'app/data/blob.bin.cuck-part'))).rejects.toThrow();
  });

  it('negative control: a byte flipped on the way is caught and never takes the name', async () => {
    const a = await machine('a4');
    await writeFile(join(a.root, 'one.bin'), randomBytes(700 * 1024));
    const b = await machine('b4', {
      tamper: (input) => {
        const bytes = Buffer.from(String(input['stdin']), 'base64');
        bytes[0] = (bytes[0] ?? 0) ^ 0xff;
        input['stdin'] = bytes.toString('base64');
      },
    });
    const report = await copyFiles(a.host, 'one.bin', b.host, 'one.bin', run());
    expect(report.verified).toBe(false);
    expect(report.failed[0]?.error).toMatch(/SHA-256/);
    await expect(stat(join(b.root, 'one.bin'))).rejects.toThrow();
    await expect(stat(join(b.root, 'one.bin.cuck-part'))).rejects.toThrow();
  });

  it('negative control: a destination that refuses commands gets nothing', async () => {
    const a = await machine('a5');
    await writeFile(join(a.root, 'f.txt'), 'x');
    const b = await machine('b5', { mode: 'plan' });
    await expect(copyFiles(a.host, 'f.txt', b.host, 'f.txt', run())).resolves.toMatchObject({ verified: false });
    await expect(stat(join(b.root, 'f.txt'))).rejects.toThrow();
  });
});
