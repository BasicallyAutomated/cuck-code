/**
 * The wire for real: the `tool-host` CLI in its own process, NDJSON over stdio — how a client drives a host written
 * in any language (the Rust host plugs in the same way). A version mismatch is refused; permission requests
 * travel to the client and back.
 */
import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatVersion, TOOL_PROTOCOL_VERSION } from '../src/protocol/version.ts';
import { spawnToolHost } from '../src/node/stdio.ts';
import type { RemoteToolHost } from '../src/wire/client.ts';
import type { PermissionRequest } from '../src/protocol/permissions.ts';
import { materialize } from './factories.ts';
import { standardFixture } from './fixture.ts';

const CLI = path.join(import.meta.dirname, '../src/node/cli.ts');
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
}, 60_000);

async function start(
  args: readonly string[],
  onPermission?: (request: PermissionRequest) => Promise<'allow_once' | 'deny'>,
): Promise<RemoteToolHost> {
  const { root, base } = await materialize(standardFixture());
  const remote = await spawnToolHost(
    process.execPath,
    [CLI, '--root', root, ...args],
    onPermission ? { onPermission } : {},
  );
  cleanups.push(async () => {
    remote.close();
    await rm(base, { recursive: true, force: true });
  });
  return remote;
}

describe('tool-host over stdio (a separate process)', () => {
  it('handshakes, reads, refuses escapes and relays permission requests', async () => {
    const asked: PermissionRequest[] = [];
    const host = await start(['--mode', 'ask'], (request) => {
      asked.push(request);
      return Promise.resolve(request.tool === 'fs.write' ? 'allow_once' : 'deny');
    });
    expect(host.hello.protocol).toBe(formatVersion(TOOL_PROTOCOL_VERSION));
    expect(host.hello.host.name).toBe('node-tool-host');
    const read = await host.call({ id: '1', tool: 'fs.read', input: { path: 'README.md' } });
    expect(read.ok && (read.output as { content: string }).content).toBe('# Sample\n\nHello world.\n');
    const escape = await host.call({ id: '2', tool: 'fs.read', input: { path: 'link-out.txt' } });
    expect(escape.ok ? null : escape.error.code).toBe('outside_root');
    const write = await host.call({ id: '3', tool: 'fs.write', input: { path: 'new.txt', content: 'x' } });
    expect(write.ok).toBe(true);
    const run = await host.call({ id: '4', tool: 'cmd.run', input: { command: 'echo hi' } });
    expect(run.ok ? null : run.error).toMatchObject({ code: 'permission_denied', details: { reason: 'user' } });
    expect(asked.map((request) => request.tool)).toEqual(['fs.write', 'cmd.run']);
  });

  it('refuses a client speaking another major version', async () => {
    const { root, base } = await materialize(standardFixture());
    cleanups.push(() => rm(base, { recursive: true, force: true }));
    const child = spawn(process.execPath, [CLI, '--root', root], { stdio: ['pipe', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stdin.write(
      `${JSON.stringify({ type: 'hello', protocol: '2.0', client: { name: 'future', version: '9' } })}\n`,
    );
    await expect.poll(() => output, { timeout: 10_000 }).toContain('protocol_error');
    child.kill();
    expect(JSON.parse(output.split('\n')[0] ?? '{}')).toMatchObject({
      type: 'error',
      error: { code: 'protocol_error' },
    });
  });

  it('answers a malformed frame with a protocol error and keeps serving', async () => {
    const { root, base } = await materialize(standardFixture());
    cleanups.push(() => rm(base, { recursive: true, force: true }));
    const child = spawn(process.execPath, [CLI, '--root', root], { stdio: ['pipe', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stdin.write(`${JSON.stringify({ type: 'hello', protocol: '1.0', client: { name: 't', version: '1' } })}\n`);
    child.stdin.write('this is not json\n');
    child.stdin.write(`${JSON.stringify({ type: 'call', id: 'a', tool: 'fs.stat', input: { path: 'README.md' } })}\n`);
    await expect.poll(() => output, { timeout: 10_000 }).toContain('"id":"a"');
    child.kill();
    const frames = output
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { type: string; error?: { code: string } });
    expect(frames.map((frame) => frame.type)).toEqual(['hello', 'error', 'result']);
    expect(frames[1]?.error?.code).toBe('protocol_error');
  });
});
