import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { detectCapabilities } from '../capabilities.ts';
import { parseConfig } from '../config.ts';
import { FakeEngine } from '../fake-engine.ts';
import { resolveRoot } from '../paths.ts';
import { Runner } from '../runner.ts';
import { RequestError } from '../strict.ts';
import type { RunnerStream } from '../terminals.ts';
import { parseRequest } from '../vocabulary.ts';
import { bridgeArgv, probeArgv } from './bridge.ts';
import { frame, StreamDemuxer } from './demux.ts';
import { MAX_FORWARDS_PER_SANDBOX, PORT_CHUNK } from './forward.ts';

const OWNER = '6f1d3a52-6a0c-4f2e-9a43-0c8b3f5e2a11';
const PROJECT = '1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d';
const LEASE = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';
const UID = process.getuid?.() ?? 1000;

let base: string;
let engine: FakeEngine;
let frames: RunnerStream[];
let clock: number;
let runner: Runner;

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'cc-runner-port-'));
  await mkdir(path.join(base, 'org', OWNER, PROJECT), { recursive: true });
  engine = new FakeEngine();
  frames = [];
  clock = 1_000_000;
  runner = new Runner(
    parseConfig({
      runnerId: 'test-1',
      hubUrl: 'ws://127.0.0.1:1/v1/runner/link',
      socketPath: '/nonexistent.sock',
      projectRoot: base,
      sandboxUid: UID,
      sandboxGid: UID,
      images: { base: `alpine@sha256:${'2'.repeat(64)}` },
      profiles: { small: { image: 'base', memoryMiB: 256, cpus: 1, pids: 128, tmpMiB: 16 } },
      idleStopSeconds: 60,
    }),
    {
      engine,
      capabilities: detectCapabilities({ CPUCfsQuota: true }, {}),
      realRoot: await resolveRoot(base),
      emit: () => undefined,
      emitStream: (f) => frames.push(f),
      now: () => clock,
    },
  );
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const ensure = async () => runner.ensureSandbox({ scope: 'org', ownerId: OWNER, projectId: PROJECT }, 'small', LEASE);

const portFrames = () => frames.filter((f) => f.kind === 'port.data' || f.kind === 'port.end');

describe('the stream demuxer', () => {
  it('joins frames split across reads and separates stderr', () => {
    const d = new StreamDemuxer();
    const whole = Buffer.concat([frame('stdout', Buffer.from('hello ')), frame('stderr', Buffer.from('oops'))]);
    const out = [...d.push(whole.subarray(0, 5)), ...d.push(whole.subarray(5, 11)), ...d.push(whole.subarray(11))];
    expect(out.map((c) => `${c.stream}:${c.bytes.toString()}`)).toEqual(['stdout:hello ', 'stderr:oops']);
  });

  it('stops at an impossible header instead of buffering forever', () => {
    const d = new StreamDemuxer(1024);
    const bad = Buffer.alloc(8);
    bad[0] = 1;
    bad.writeUInt32BE(1_000_000, 4);
    expect(d.push(bad)).toEqual([]);
    expect(d.broken).toBe(true);
    expect(d.push(frame('stdout', Buffer.from('x')))).toEqual([]);
  });
});

describe('the bridge argv', () => {
  it('carries the port as an argument, never inside a script', () => {
    const argv = bridgeArgv(5173);
    expect(argv.slice(0, 2)).toEqual(['/bin/sh', '-c']);
    expect(argv.at(-1)).toBe('5173');
    expect(argv.slice(0, -1).join('\n')).not.toContain('5173');
    expect(probeArgv(8080).at(-1)).toBe('8080');
  });
});

describe('port forwards', () => {
  it('round-trips bytes and ends with port.end after the port closes', async () => {
    const sandbox = await ensure();
    const { connId } = await runner.ports.open(sandbox.sandboxId, 5173);
    await runner.ports.write(connId, Buffer.from('ping'));
    runner.ports.endInput(connId);
    await expect.poll(() => portFrames().length).toBe(2);
    expect(portFrames()[0]).toEqual({ kind: 'port.data', connId, data: Buffer.from('ping').toString('base64') });
    expect(portFrames()[1]).toEqual({ kind: 'port.end', connId, error: null });
    expect(runner.ports.size).toBe(0);
    const raw = [...engine.raws.values()][0];
    expect(raw?.spec.argv.at(-1)).toBe('5173');
  });

  it('chunks large answers into frames of at most PORT_CHUNK bytes', async () => {
    const sandbox = await ensure();
    const { connId } = await runner.ports.open(sandbox.sandboxId, 5173);
    const big = Buffer.alloc(PORT_CHUNK * 2 + 10, 7);
    for (let at = 0; at < big.length; at += 40_000) await runner.ports.write(connId, big.subarray(at, at + 40_000));
    const sizes = portFrames().flatMap((f) => (f.kind === 'port.data' ? [Buffer.from(f.data, 'base64').length] : []));
    expect(sizes.every((size) => size <= PORT_CHUNK)).toBe(true);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(big.length);
  });

  it('reports the bridge failing (nothing listening) as the end reason', async () => {
    engine.rawHandler = (_spec, io) => {
      setTimeout(() => {
        io.err('cc-forward: ECONNREFUSED\n');
        io.exit(2);
      }, 0);
      return { input: () => undefined, eof: () => undefined };
    };
    const sandbox = await ensure();
    const { connId } = await runner.ports.open(sandbox.sandboxId, 5173);
    await expect.poll(() => portFrames().length).toBe(1);
    expect(portFrames()[0]).toEqual({ kind: 'port.end', connId, error: 'cc-forward: ECONNREFUSED' });
  });

  it('holds the sandbox from the idle stop while a forward is open, and releases it after', async () => {
    const sandbox = await ensure();
    const { connId } = await runner.ports.open(sandbox.sandboxId, 5173);
    clock += 120_000;
    await runner.tick();
    expect(engine.calls.some((call) => call.startsWith('stop '))).toBe(false);
    runner.ports.close(connId);
    clock += 120_000;
    await runner.tick();
    expect(engine.calls.some((call) => call.startsWith('stop '))).toBe(true);
  });

  it("refuses a container that is not this runner's, a stopped sandbox, and too many forwards", async () => {
    const stranger = engine.add('someone-else', { 'cc.runner': 'other' });
    await expect(runner.ports.open(stranger.id, 5173)).rejects.toMatchObject({ code: 'not_found' });
    const sandbox = await ensure();
    for (let i = 0; i < MAX_FORWARDS_PER_SANDBOX; i += 1) await runner.ports.open(sandbox.sandboxId, 5173);
    await expect(runner.ports.open(sandbox.sandboxId, 5173)).rejects.toBeInstanceOf(RequestError);
    await runner.stop(sandbox.sandboxId);
    await expect(runner.ports.open(sandbox.sandboxId, 5173)).rejects.toMatchObject({ code: 'refused' });
  });

  it('answers not_found for a forward it never opened', async () => {
    await expect(runner.ports.write('0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3e', Buffer.from('x'))).rejects.toMatchObject({
      code: 'not_found',
    });
  });
});

describe('the port vocabulary', () => {
  const sandboxId = 'a'.repeat(64);
  it('takes a sandbox and an unprivileged port, and nothing else', () => {
    expect(parseRequest({ op: 'portOpen', args: { sandboxId, port: 5173 } })).toEqual({
      op: 'portOpen',
      sandboxId,
      port: 5173,
    });
    for (const port of [0, 22, 80, 1023, 65536, 5173.5, '5173']) {
      expect(() => parseRequest({ op: 'portOpen', args: { sandboxId, port } })).toThrow(RequestError);
    }
    expect(() => parseRequest({ op: 'portOpen', args: { sandboxId, port: 5173, host: '10.0.0.1' } })).toThrow(
      RequestError,
    );
  });

  it('decodes base64 writes and refuses anything else', () => {
    const connId = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';
    const parsed = parseRequest({ op: 'portWrite', args: { connId, data: Buffer.from('GET /').toString('base64') } });
    expect(parsed.op === 'portWrite' && parsed.data.toString()).toBe('GET /');
    expect(() => parseRequest({ op: 'portWrite', args: { connId, data: 'not base64!' } })).toThrow(RequestError);
    expect(() => parseRequest({ op: 'portWrite', args: { connId, data: 'A'.repeat(70_000) } })).toThrow(RequestError);
  });
});
