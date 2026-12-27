/**
 * A2c.2 (T1): screenshot_page against the REAL `playwright-1.55` browser image, network-none, with the fixture site
 * served inside the same container. Needs Docker and the image: set CC_BROWSER_IMAGE=<repository@digest> (the T1 script
 * run-t1.sh does); without it the file is skipped, so the default `node` project never starts a container.
 */
import { spawn, execFileSync } from 'node:child_process';
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CODE_PROFILE, createRuntime, inProcessToolHost } from '@cuckcode/agent-runtime';
import { createScreenshotTools } from '@cuckcode/agent-runtime/tools';
import type { AgentToolContext, AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import type { ToolHostPort } from '@cuckcode/agent-runtime/ports';
import { done } from '@cuckcode/agent-runtime/testing';
import { rig, type Rig } from '../harness.ts';

const IMAGE = process.env['CC_BROWSER_IMAGE'];
const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Decodes an 8-bit RGB/RGBA PNG just enough to read one pixel. */
function pixel(png: Buffer, x: number, y: number): [number, number, number] {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const channels = png[25] === 6 ? 4 : 3;
  const idat: Buffer[] = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rows: Buffer[] = [];
  for (let row = 0; row < height; row += 1) {
    const start = row * (stride + 1);
    const filter = raw[start] ?? 0;
    const line = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
    const prior = rows[row - 1] ?? Buffer.alloc(stride);
    for (let i = 0; i < stride; i += 1) {
      const a = i >= channels ? (line[i - channels] ?? 0) : 0;
      const b = prior[i] ?? 0;
      const c = i >= channels ? (prior[i - channels] ?? 0) : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const add = [0, a, b, (a + b) >> 1, paeth][filter] ?? 0;
      line[i] = ((line[i] ?? 0) + add) & 255;
    }
    rows.push(line);
  }
  const at = x * channels;
  const line = rows[y] ?? Buffer.alloc(stride);
  return [line[at] ?? 0, line[at + 1] ?? 0, line[at + 2] ?? 0];
}

const SERVER = `const http=require('http'),fs=require('fs'),path=require('path');
http.createServer((q,s)=>{const f=path.join('/work/site',q.url==='/'?'index.html':q.url.split('?')[0]);
fs.readFile(f,(e,d)=>{if(e){s.writeHead(404).end();return}s.writeHead(200,{'content-type':f.endsWith('.css')?'text/css':'text/html'}).end(d)})}).listen(5173,'127.0.0.1');`;

describe.skipIf(IMAGE === undefined)('A2c.2 screenshot_page in the browser image', () => {
  let r: Rig;
  let container = '';
  let toolHost: ToolHostPort;
  const tools = createScreenshotTools({ isSandboxHost: (host) => host.name === 'sandbox', appFolder: '.acmecode' });

  const exec = (command: string, stdin?: string) =>
    new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn('docker', ['exec', '-i', '-w', '/work', container, 'sh', '-c', command]);
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
      child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
      child.on('close', (code) => {
        resolve({ code, stdout, stderr });
      });
      child.stdin.end(stdin ?? '');
    });

  beforeAll(async () => {
    r = await rig({ runtime: { extraToolSets: [tools] } });
    await cp(path.join(HERE, 'fixture-site'), path.join(r.root, 'site'), { recursive: true });
    await writeFile(path.join(r.root, 'serve.cjs'), SERVER);
    const { uid, gid } = os.userInfo();
    container = execFileSync(
      'docker',
      [
        'run',
        '-d',
        '--rm',
        '--network',
        'none',
        '--user',
        `${String(uid)}:${String(gid)}`,
        '-e',
        'HOME=/tmp',
        '-v',
        `${r.root}:/work`,
        '-w',
        '/work',
        IMAGE ?? '',
        'sleep',
        '900',
      ],
      { encoding: 'utf8' },
    ).trim();
    await exec('node serve.cjs >/tmp/serve.log 2>&1 &');
    const real = inProcessToolHost(r.host);
    toolHost = {
      hello: async () => ({ ...(await real.hello()), host: { name: 'sandbox', version: '1', platform: 'linux' } }),
      call: async (c, o) => {
        if (c.tool !== 'cmd.run') return real.call(c, o);
        const input = c.input as { command: string; stdin?: string };
        const ran = await exec(input.command, input.stdin);
        return {
          ok: true,
          output: {
            exitCode: ran.code,
            signal: null,
            termination: 'exit',
            stdout: ran.stdout,
            stderr: ran.stderr,
            truncated: false,
            durationMs: 0,
          },
        };
      },
      setMode: (m) => real.setMode(m),
      onPermissionRequest: (h) => real.onPermissionRequest(h),
    };
  }, 120_000);

  afterAll(async () => {
    if (container !== '') execFileSync('docker', ['rm', '-f', container], { stdio: 'ignore' });
    await r.cleanup();
  });

  async function shot(args: unknown, host: ToolHostPort = toolHost) {
    const s = await r.session();
    const tool = r.runtime.catalogue.get('screenshot_page') as AnyAgentTool;
    const context: AgentToolContext = {
      session: s,
      ports: { ...r.ports, toolHost: host },
      ledger: s.ledger,
      signal: new AbortController().signal,
      emitPart: () => undefined,
    };
    const checked = await tool.input['~standard'].validate(args);
    if (checked.issues !== undefined) throw new Error(checked.issues.map((i) => i.message).join('; '));
    return tool.execute(context, checked.value);
  }
  const bytes = async (relative: string) => readFile(path.join(r.root, relative));

  it('a fixture page reaches the model as an image block with its real size and colours, no base64 in the text', async () => {
    const reply = [
      [
        { type: 'tool_use' as const, id: 's1', name: 'screenshot_page', input: { url: 'http://localhost:5173/' } },
        done('tool_use'),
      ],
      [done('end_turn')],
    ] as const;
    const result = await shot({ url: 'http://localhost:5173/' });
    expect(result).toMatchObject({ ok: true, value: { mediaType: 'image/png', width: 1280, height: 800 } });
    if (!result.ok) return;
    const value = result.value as { path: string; image: { mediaType: string; data: string } };
    const png = Buffer.from(value.image.data, 'base64');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1280, 800]);
    // the first band is the fixture's red, under the 60px header
    expect(pixel(png, 640, 200)).toEqual([200, 30, 30]);
    expect(pixel(png, 10, 10)).toEqual([34, 34, 34]);
    // and through the model path: the runtime hands the model an image part and keeps base64 out of the text
    const turnRig = await rig({ runtime: { extraToolSets: [tools] }, replies: reply });
    try {
      const turnRuntime = createRuntime(
        { ...turnRig.ports, toolHost },
        { ...CODE_PROFILE, maxStepsPerTurn: 12, toolFolders: [...CODE_PROFILE.toolFolders, 'screenshots'] },
        { jsonSchemaOf: () => ({}), extraToolSets: [tools] },
      );
      const s = await turnRuntime.createSession({
        projectId: 'p1',
        title: 't',
        mode: 'bypass',
        ceiling: { max: 'bypass', reason: 'keys' },
      });
      await turnRuntime.runTurn(s.id, 'look', turnRig.io, new AbortController().signal);
      const last = turnRig.model.requests[1]?.messages.at(-1)?.content ?? [];
      const image = last[1] as { type: string; mediaType: string; data: string };
      const text = (last[0] as { content: string }).content;
      expect(last[0]).toMatchObject({ type: 'tool_result', isError: false });
      expect(image).toMatchObject({ type: 'image', mediaType: 'image/png' });
      expect(image.data.length).toBeGreaterThan(1000);
      expect(text).not.toContain(image.data.slice(0, 200));
      expect(JSON.parse(text)).toMatchObject({ width: 1280, height: 800 });
    } finally {
      await turnRig.cleanup();
    }
  }, 120_000);

  it('the phone viewport produces a portrait image, and full_page captures the whole scroll', async () => {
    const phone = await shot({ url: 'http://localhost:5173/', viewport: 'phone' });
    expect(phone).toMatchObject({ ok: true, value: { width: 390, height: 844 } });
    const full = await shot({ url: 'http://127.0.0.1:5173/', full_page: true });
    expect(full, JSON.stringify(full)).toMatchObject({ ok: true, value: { width: 1280 } });
    const height = full.ok ? (full.value as { height: number }).height : 0;
    expect(height).toBeGreaterThanOrEqual(60 + 3 * 900);
    // the third band is only in the full page: blue at its middle
    if (full.ok) {
      const png = await bytes((full.value as { path: string }).path);
      expect(pixel(png, 640, 60 + 2 * 900 + 400)).toEqual([30, 60, 200]);
    }
    const mobileFull = await shot({ path: 'site/index.html', viewport: 'phone', full_page: true });
    expect(mobileFull).toMatchObject({ ok: true, value: { width: 390 } });
  }, 120_000);

  it('serves a file from the project too', async () => {
    const file = await shot({ path: 'site/index.html', viewport: 'tablet' });
    expect(file).toMatchObject({ ok: true, value: { width: 768, height: 1024 } });
  }, 60_000);

  it('refuses a non-loopback URL, a path outside the project, and (in the helper too) anything but loopback', async () => {
    expect(await shot({ url: 'https://example.com/' })).toMatchObject({ ok: false, reason: 'refused' });
    expect(await shot({ url: 'http://10.0.0.5:5173/' })).toMatchObject({ ok: false, reason: 'refused' });
    expect(await shot({ path: '../x.html' })).toMatchObject({ ok: false, reason: 'refused' });
    // the helper is the last gate: called with a bad target directly, it exits non-zero without a browser
    const request = (target: unknown) =>
      JSON.stringify({
        target,
        out: '.acmecode/screenshots/x.png',
        width: 100,
        height: 100,
        mobile: false,
        fullPage: false,
        settleMs: 0,
        timeoutMs: 20000,
      });
    const bad = await exec(
      'node .acmecode/tools/screenshot_page.mjs',
      request({ kind: 'url', value: 'http://example.com/' }),
    );
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain('loopback');
    const escape = await exec(
      'node .acmecode/tools/screenshot_page.mjs',
      request({ kind: 'file', value: '../../etc/passwd' }),
    );
    expect(escape.code).toBe(1);
  }, 60_000);

  it('a run outside a sandbox host is refused and starts no browser', async () => {
    const real = inProcessToolHost(r.host);
    const calls: string[] = [];
    const hub: ToolHostPort = {
      ...real,
      hello: async () => ({ ...(await real.hello()), host: { name: 'hub-process', version: '1', platform: 'linux' } }),
      call: (c, o) => (calls.push(c.tool), real.call(c, o)),
    };
    expect(await shot({ url: 'http://localhost:5173/' }, hub)).toMatchObject({ ok: false, reason: 'refused' });
    expect(calls).not.toContain('cmd.run');
    await rm(path.join(r.root, 'nothing'), { force: true });
  });
});
