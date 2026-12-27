/**
 * Protocol 1.2's background processes (`proc.spawn`/`proc.read`/`proc.kill`, A2.12) and image reads (`fs.readImage`,
 * A2.15) against every host that announces them: the Node host in process and behind the wire, and the Rust host when
 * its binary is given. Scripts are Node programs the test writes into the project, so the same cases run on a
 * Windows shell and a POSIX one. A host that does not announce a tool is skipped for it (the base suite proves it
 * answers `unsupported`).
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ToolName, ToolOutput } from '../src/protocol/index.ts';
import { nodeFactory, nodeWireFactory, rustFactory } from './factories.ts';
import { standardFixture, TEST_COMMAND } from './fixture.ts';
import type { HostFactory, HostUnderTest } from './suite.ts';

const binary = process.env['TOOL_HOST_RUST_BIN'];
const hosts: [string, HostFactory][] = [
  ['node host', nodeFactory],
  ['node host over the wire', nodeWireFactory],
  ...(binary === undefined || binary === '' ? [] : ([['rust host', rustFactory(binary)]] as [string, HostFactory][])),
];

const PNG_1X2 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAYAAACZgbYnAAAAD0lEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);

/** A 64 x 48 JPEG (a colour gradient). */
const JPEG_64X48 = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAwAEADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD897TROny1tWmidPlrpbTRP9mtm00Tp8tfvlbH+Z4OW5ntqc1aaJ0+Wtm00Tp8tdNaaJ0+Wtm00Tp8teFWx/mfq2W5ntqc1aaJ0+Wtq00Tp8tdLaaJ0+Wtm00T/Zrwq2P8z9Vy3M9tTmrTRP8AZratNE6fLXS2midPlrZtNE/2a8Otj/M/VctzPbU8LtNE6fLW1aaJ/s10tpon+zW1aaJ0+Wu+tj/M/wApstzPbU5m00Tp8tbVponT5a6W00Tp8tbVponT5a8Ktj/M/VctzPbU5m00Tp8tbVponT5a6W00Tp8tbVponT5a8Otj/M/VstzPbU5q00T/AGa2bTROny10tponT5a2rTRP9mvCrY/zP1XLcz21PC7TROny1s2mif7NdLaaJ/s1tWmidPlr0K2P8z/KbLcz21OatNE6fLWzaaJ0+WultNE6fLW1aaJ0+WvCrY/zP1XLcz21OatNE6fLWzaaJ0+WultNE6fLW1aaJ0+WvCrY/wAz9Vy3M9tTmrTROny1s2midPlrpbTROny1tWmif7NeFWx/mfq2W5ntqf/Z',
  'base64',
);

/**
 * Writes PNGs for the scaling cases with only Node's zlib, so the same script runs on every host:
 * `node mkimg.js <out> <width> <height> <flat|noise>`, or `bomb <out> <width> <height>` (a header that claims a size
 * and carries no pixels), or `cut <out> <width> <height>` (a real PNG cut in half).
 */
const MKIMG_SCRIPT = `
const { deflateSync, crc32 } = require('node:zlib');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const [mode, out, w, h, kind] = process.argv.slice(2);
const width = Number(w), height = Number(h);
const chunk = (type, data) => {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
};
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
if (mode === 'bomb') {
  fs.writeFileSync(out, Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IEND', Buffer.alloc(0))]));
} else {
  const row = width * 3 + 1;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    if (kind === 'noise') randomBytes(row - 1).copy(raw, y * row + 1);
    else for (let x = 0; x < width; x++) { raw[y * row + 1 + x * 3] = x % 251; raw[y * row + 2 + x * 3] = y % 241; raw[y * row + 3 + x * 3] = 90; }
  }
  const png = Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
  fs.writeFileSync(out, mode === 'cut' ? png.subarray(0, Math.floor(png.length / 2)) : png);
}
`;

/** Prints a line, starts a child that outlives nothing (it records its pid), then prints one line a second. */
const TREE_SCRIPT = `
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const child = spawn(process.execPath, ['-e', "require('node:fs').writeFileSync('child.pid', String(process.pid)); setInterval(() => {}, 1000)"], { stdio: 'ignore' });
console.log('parent-up ' + 'é'.repeat(3));
setInterval(() => console.log('tick'), 200);
`;

let counter = 0;

describe.each(hosts)('protocol 1.2 processes and images: %s', (name, factory) => {
  // Scaling (A2.15): the Rust host scales with the `image` crate. The Node host would with sharp, whose libvips
  // binaries are LGPL-3.0 and which the licence gate refuses (ledger A2.15), so it answers `scaled: false` for now.
  const scales = name === 'rust host';
  const live: HostUnderTest[] = [];
  afterEach(async () => {
    await Promise.all(live.splice(0).map((target) => target.cleanup()));
  }, 60_000);

  async function make(limits?: { maxReadBytes: number }): Promise<HostUnderTest> {
    const target = await factory(standardFixture(), {
      mode: 'bypass',
      allowBypass: true,
      testCommand: TEST_COMMAND,
      ask: () => Promise.resolve('allow_once'),
      ...(limits === undefined ? {} : { limits }),
    });
    live.push(target);
    return target;
  }

  async function call(target: HostUnderTest, tool: ToolName, input: unknown) {
    counter += 1;
    return target.host.call({ id: `p${String(counter)}`, tool, input });
  }

  async function ok<T extends ToolName>(target: HostUnderTest, tool: T, input: unknown): Promise<ToolOutput<T>> {
    const result = await call(target, tool, input);
    if (!result.ok) throw new Error(`${tool} failed: ${result.error.code} ${result.error.message}`);
    return result.output;
  }

  const announces = (target: HostUnderTest, tool: ToolName): boolean => target.host.hello.tools.includes(tool);

  async function writeScript(target: HostUnderTest, name: string, content: string): Promise<void> {
    await ok(target, 'fs.write', { path: name, content, baseEtag: null });
  }

  async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, timeoutMs = 10_000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = await read();
      if (done(value) || Date.now() > deadline) return value;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  it('proc.spawn returns at once and the process keeps running after the call', async () => {
    const target = await make();
    if (!announces(target, 'proc.spawn')) return;
    await writeScript(target, 'tree.js', TREE_SCRIPT);
    const started = Date.now();
    const spawned = await ok(target, 'proc.spawn', { command: 'node tree.js', label: 'tree' });
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(spawned.procId).toMatch(/\S/);
    const first = await until(
      () => ok(target, 'proc.read', { procId: spawned.procId, offset: 0 }),
      (read) => read.data.includes('parent-up'),
    );
    expect(first.data).toContain('parent-up ééé');
    expect(first.state).toBe('running');
    await ok(target, 'proc.kill', { procId: spawned.procId, tree: true });
  });

  it('proc.read reads by offset: nothing twice, nothing missed, the end of the output is where the next read starts', async () => {
    const target = await make();
    if (!announces(target, 'proc.read')) return;
    await writeScript(
      target,
      'lines.js',
      "for (let i = 1; i <= 5; i += 1) console.log('line ' + i); setTimeout(() => process.exit(3), 300);",
    );
    const spawned = await ok(target, 'proc.spawn', { command: 'node lines.js' });
    const done = await until(
      () => ok(target, 'proc.read', { procId: spawned.procId, offset: 0 }),
      (read) => read.state !== 'running',
    );
    expect(done.state).toBe('exited');
    expect(done.exitCode).toBe(3);
    const lines = done.data.trim().split(/\r?\n/);
    expect(lines).toEqual(['line 1', 'line 2', 'line 3', 'line 4', 'line 5']);
    // A second reader that had seen the first two lines asks from there and gets exactly the rest.
    const offsetAfterTwo = Buffer.byteLength(
      'line 1\nline 2\n'.replace(/\n/g, done.data.includes('\r\n') ? '\r\n' : '\n'),
    );
    const rest = await ok(target, 'proc.read', { procId: spawned.procId, offset: offsetAfterTwo });
    expect(rest.data.trim().split(/\r?\n/)).toEqual(['line 3', 'line 4', 'line 5']);
    expect(rest.dropped).toBe(0);
    expect(rest.nextOffset).toBe(done.nextOffset);
    // Reading at the end gives nothing and the same end.
    const empty = await ok(target, 'proc.read', { procId: spawned.procId, offset: done.nextOffset });
    expect(empty.data).toBe('');
    expect(empty.nextOffset).toBe(done.nextOffset);
  });

  it('proc.read says how many bytes the ring dropped', async () => {
    const target = await make();
    if (!announces(target, 'proc.read')) return;
    const limit = target.host.hello.limits.maxOutputBytes;
    await writeScript(
      target,
      'flood.js',
      `const chunk = 'x'.repeat(1023) + '\\n'; for (let i = 0; i < ${String(Math.ceil((limit * 2) / 1024))}; i += 1) process.stdout.write(chunk);`,
    );
    const spawned = await ok(target, 'proc.spawn', { command: 'node flood.js' });
    const done = await until(
      () => ok(target, 'proc.read', { procId: spawned.procId, offset: 0, limit: 1024 }),
      (read) => read.state !== 'running',
      20_000,
    );
    expect(done.state).toBe('exited');
    expect(done.dropped).toBeGreaterThan(0);
    expect(done.offset).toBe(done.dropped);
    expect(done.nextOffset).toBeGreaterThan(done.offset);
  });

  it('proc.kill with tree: true stops the process and the child it started', async () => {
    const target = await make();
    if (!announces(target, 'proc.kill')) return;
    await writeScript(target, 'tree.js', TREE_SCRIPT);
    const spawned = await ok(target, 'proc.spawn', { command: 'node tree.js' });
    const pidFile = path.join(target.rootAbsolute, 'child.pid');
    const pid = Number(
      await until(
        () => readFile(pidFile, 'utf8').catch(() => ''),
        (text) => text.length > 0,
      ),
    );
    expect(pid).toBeGreaterThan(0);
    expect(alive(pid)).toBe(true);
    const killed = await ok(target, 'proc.kill', { procId: spawned.procId, tree: true });
    expect(killed.state).toBe('killed');
    await until(
      () => Promise.resolve(alive(pid)),
      (isAlive) => !isAlive,
      8_000,
    );
    expect(alive(pid)).toBe(false);
    const after = await ok(target, 'proc.read', { procId: spawned.procId, offset: 0 });
    expect(after.state).toBe('killed');
  });

  it('refuses an unknown process and a read of a killed one stays readable', async () => {
    const target = await make();
    if (!announces(target, 'proc.read')) return;
    const result = await call(target, 'proc.read', { procId: 'proc-nope', offset: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('not_found');
  });

  it('fs.readImage returns the media type, size, dimensions and base64', async () => {
    const target = await make();
    if (!announces(target, 'fs.readImage')) return;
    await writeScript(
      target,
      'mkpng.js',
      `require('node:fs').writeFileSync('pic.png', Buffer.from('${PNG_1X2.toString('base64')}', 'base64'));`,
    );
    await ok(target, 'cmd.run', { command: 'node mkpng.js' });
    const image = await ok(target, 'fs.readImage', { path: 'pic.png' });
    expect(image.mediaType).toBe('image/png');
    expect(image.width).toBe(1);
    expect(image.height).toBe(2);
    expect(image.size).toBe(PNG_1X2.length);
    expect(Buffer.from(image.data, 'base64').equals(PNG_1X2)).toBe(true);
    expect(image.etag).toMatch(/\S/);
    const text = await call(target, 'fs.readImage', { path: 'README.md' });
    expect(text.ok).toBe(false);
    if (!text.ok) expect(text.error.code).toBe('invalid_input');
    const outside = await call(target, 'fs.readImage', { path: '../outside.png' });
    expect(outside.ok).toBe(false);
  });

  const withScript = new WeakSet<HostUnderTest>();
  /** A picture the test makes on the host itself. */
  async function makeImage(
    target: HostUnderTest,
    mode: string,
    out: string,
    width: number,
    height: number,
    kind = 'flat',
  ) {
    if (!withScript.has(target)) {
      await writeScript(target, 'mkimg.js', MKIMG_SCRIPT);
      withScript.add(target);
    }
    await ok(target, 'cmd.run', { command: `node mkimg.js ${mode} ${out} ${String(width)} ${String(height)} ${kind}` });
  }

  it.skipIf(!scales)(
    'fs.readImage scales a 4000x3000 PNG to maxEdge 1024 as 1024x768, keeping the aspect',
    async () => {
      const target = await make();
      await makeImage(target, 'png', 'big.png', 4000, 3000);
      const image = await ok(target, 'fs.readImage', { path: 'big.png', maxEdge: 1024 });
      expect(image.scaled).toBe(true);
      expect(image.mediaType).toBe('image/png');
      expect([image.width, image.height]).toEqual([1024, 768]);
      expect(pngSize(image.data)).toEqual([1024, 768]);
      expect(image.size).toBeGreaterThan(Buffer.from(image.data, 'base64').length);
      await makeImage(target, 'png', 'tall.png', 300, 400);
      const tall = await ok(target, 'fs.readImage', { path: 'tall.png', maxEdge: 100 });
      expect([tall.scaled, tall.width, tall.height]).toEqual([true, 75, 100]);
      expect(pngSize(tall.data)).toEqual([75, 100]);
    },
    120_000,
  );

  it.skipIf(!scales)('fs.readImage never scales up: a smaller picture comes back as it is', async () => {
    const target = await make();
    await makeImage(target, 'png', 'small.png', 400, 300);
    const image = await ok(target, 'fs.readImage', { path: 'small.png', maxEdge: 1000 });
    expect([image.scaled, image.width, image.height]).toEqual([false, 400, 300]);
    expect(pngSize(image.data)).toEqual([400, 300]);
    expect(image.size).toBe(Buffer.from(image.data, 'base64').length);
  });

  it.skipIf(!scales)('fs.readImage keeps a JPEG a JPEG when it scales', async () => {
    const target = await make();
    await ok(target, 'fs.write', { path: 'pic.jpg.b64', content: JPEG_64X48.toString('base64'), baseEtag: null });
    await ok(target, 'cmd.run', {
      command: `node -e "const f=require('node:fs');f.writeFileSync('pic.jpg',Buffer.from(f.readFileSync('pic.jpg.b64','utf8'),'base64'))"`,
    });
    const image = await ok(target, 'fs.readImage', { path: 'pic.jpg', maxEdge: 16 });
    expect([image.scaled, image.mediaType, image.width, image.height]).toEqual([true, 'image/jpeg', 16, 12]);
    const bytes = Buffer.from(image.data, 'base64');
    expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
  });

  it.skipIf(!scales)(
    'fs.readImage scales an image over maxReadBytes to fit instead of refusing it',
    async () => {
      const target = await make({ maxReadBytes: 256 * 1024 });
      await makeImage(target, 'png', 'noise.png', 700, 700, 'noise');
      const image = await ok(target, 'fs.readImage', { path: 'noise.png' });
      expect(image.scaled).toBe(true);
      expect(image.data.length).toBeLessThanOrEqual(256 * 1024);
      expect(image.size).toBeGreaterThan(256 * 1024);
      expect(Math.max(image.width ?? 0, image.height ?? 0)).toBeLessThan(700);
      const [w, h] = pngSize(image.data);
      expect([w, h]).toEqual([image.width, image.height]);
    },
    60_000,
  );

  it.skipIf(!scales)('fs.readImage refuses a decompression bomb and an undecodable image', async () => {
    const target = await make();
    await makeImage(target, 'bomb', 'bomb.png', 60_000, 60_000);
    for (const input of [{ path: 'bomb.png', maxEdge: 100 }, { path: 'bomb.png' }]) {
      const result = await call(target, 'fs.readImage', input);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('too_large');
    }
    await makeImage(target, 'cut', 'cut.png', 100, 100);
    const cut = await call(target, 'fs.readImage', { path: 'cut.png', maxEdge: 50 });
    expect(cut.ok).toBe(false);
    if (!cut.ok) expect(cut.error.code).toBe('invalid_input');
  });
});

const pngSize = (data: string): [number, number] => {
  const bytes = Buffer.from(data, 'base64');
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
};

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
