/**
 * The previews module's pure parts (the whole stack is scripts/verify/previews.ts): capabilities, the works-as-a-page
 * check, the storage shim, shares and passwords, the header rules and the bundle's file resolution.
 */
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword, mayOpen, passwordMatches, TryLimiter } from './access.ts';
import { compareManifests, servedFile, staticTarget, walkBuild } from './bundle.ts';
import { capabilityKey, signCap, verifyCap } from './capability.ts';
import { inboundHeaders, outboundHeaders, rewriteLocation, SANDBOX_CSP, serializeHead } from './headers.ts';
import { capsFor, PUBLIC_MAX_PLAYERS, PUBLIC_MAX_SECONDS } from './multiplayer.ts';
import { checkCommand } from './processes.ts';
import { injectFirst, parseStorage, shimScript, STORAGE_LIMIT } from './shim.ts';
import { checkBuild } from './works-check.ts';
import { choicesPath, pickMessage } from './choice-text.ts';
import { landingLink, landingTarget } from './landing.ts';
import { classifyRenderer, pngStats } from './png-stats.ts';

const PAGE = '0b9e6f3a-4c1d-4e8a-9f2b-7d5c3a1e9b04';
const SECRET = 'a-server-secret-of-at-least-32-characters';

describe('capability paths', () => {
  const key = capabilityKey(SECRET, 'page');
  const cap = { p: PAGE, v: 2, u: `anon:${'x'.repeat(20)}`, exp: 2_000 };

  it('verifies its own token and reads back what it names', () => {
    expect(verifyCap(key, signCap(key, cap), 1_000)).toEqual({ ok: true, cap });
  });
  it('refuses an expired token, a tampered one, another purpose’s and another server’s', () => {
    const token = signCap(key, cap);
    expect(verifyCap(key, token, 2_000)).toEqual({ ok: false, reason: 'expired' });
    const [payload = '', mac = ''] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ ...cap, v: 1 })).toString('base64url');
    expect(verifyCap(key, `${forged}.${mac}`, 1_000)).toEqual({ ok: false, reason: 'invalid' });
    expect(verifyCap(capabilityKey(SECRET, 'live'), token, 1_000)).toEqual({ ok: false, reason: 'invalid' });
    expect(verifyCap(capabilityKey(`${SECRET}-other`, 'page'), token, 1_000)).toEqual({ ok: false, reason: 'invalid' });
    expect(verifyCap(key, `${payload}.`, 1_000)).toEqual({ ok: false, reason: 'invalid' });
  });
  it('refuses a payload that is not a capability even when signed', () => {
    const odd = Buffer.from(JSON.stringify({ p: 'not-a-uuid', v: 1, u: 'x', exp: 9e9 })).toString('base64url');
    const mac = signCap(key, cap).split('.')[1] ?? '';
    expect(verifyCap(key, `${odd}.${mac}`, 0).ok).toBe(false);
  });
});

describe('the works-as-a-page check (A0.6)', () => {
  const run = (files: Record<string, string>) =>
    checkBuild(
      Object.entries(files).map(([file, text]) => ({ path: file, size: text.length })),
      (file) => Promise.resolve(files[file] ?? ''),
    );

  it('passes a plain page, noting localStorage (the shim covers it)', async () => {
    const result = await run({
      'index.html': '<script src="./app.js"></script>',
      'app.js': 'localStorage.setItem("a","b")',
    });
    expect(result.verdict).toBe('page');
    expect(result.findings).toEqual([{ code: 'local-storage', severity: 'notes', file: 'app.js', line: 1 }]);
  });
  it('needs a service for URL workers, SharedArrayBuffer, IndexedDB and root-absolute paths', async () => {
    const result = await run({
      'index.html': '<script src="/app.js"></script>',
      'app.js': ['const w = new Worker("w.js")', 'new SharedArrayBuffer(8)', 'indexedDB.open("x")'].join('\n'),
    });
    expect(result.verdict).toBe('service');
    expect(result.findings.map((finding) => `${finding.code}:${finding.file}:${String(finding.line)}`)).toEqual(
      expect.arrayContaining([
        'root-absolute:index.html:1',
        'url-worker:app.js:1',
        'shared-array-buffer:app.js:2',
        'indexeddb-open:app.js:3',
      ]),
    );
    expect(result.findings.some((finding) => finding.code === 'indexeddb')).toBe(false);
  });
  it('allows a worker built from a blob, warns about a mention of IndexedDB, and needs an index.html', async () => {
    const blob = await run({
      'index.html': '<p>',
      'a.js': 'new Worker(URL.createObjectURL(b)); new Worker("blob:x"); if (window.indexedDB) {}',
    });
    expect(blob.verdict).toBe('page');
    expect(blob.findings.map((finding) => finding.code)).toEqual(['indexeddb']);
    expect((await run({ 'main.html': '<p>' })).findings[0]).toEqual({
      code: 'no-index',
      severity: 'blocks',
      file: '',
      line: null,
    });
  });
});

describe('the storage shim', () => {
  it('goes first in the head, after a doctype, or first of all', () => {
    expect(injectFirst('<!doctype html><html><head lang="x"><title>t</title></head></html>', 'S')).toBe(
      '<!doctype html><html><head lang="x">S<title>t</title></head></html>',
    );
    expect(injectFirst('<!DOCTYPE html><p>hi', 'S')).toBe('<!DOCTYPE html>S<p>hi');
    expect(injectFirst('<p>hi', 'S')).toBe('S<p>hi');
  });
  it('cannot be broken out of by saved data', () => {
    const script = shimScript('/p/x/c/y/', { k: '</script><script>alert(1)</script>\u2028' });
    expect(script.match(/<\/script>/g)).toHaveLength(1);
    expect(script).not.toContain('\u2028');
  });
  it('accepts only a flat map of strings under the limit', () => {
    expect(parseStorage('{"a":"b"}')).toEqual({ a: 'b' });
    expect(parseStorage('{"a":1}')).toBeNull();
    expect(parseStorage('[1]')).toBeNull();
    expect(parseStorage('nope')).toBeNull();
    expect(parseStorage(JSON.stringify({ a: 'x'.repeat(STORAGE_LIMIT) }))).toBeNull();
  });
});

describe('shares and passwords', () => {
  it('lets in the project’s viewers always, and others by the mode', () => {
    const base = { projectViewer: false, named: false, passwordOk: false };
    expect(mayOpen({ ...base, mode: 'private', projectViewer: true })).toBe(true);
    expect(mayOpen({ ...base, mode: 'private', named: true, passwordOk: true })).toBe(false);
    expect(mayOpen({ ...base, mode: 'people', named: true })).toBe(true);
    expect(mayOpen({ ...base, mode: 'people', passwordOk: true })).toBe(false);
    expect(mayOpen({ ...base, mode: 'password', passwordOk: true })).toBe(true);
    expect(mayOpen({ ...base, mode: 'public' })).toBe(true);
  });
  it('hashes a password and checks it', async () => {
    const stored = await hashPassword('correct horse');
    expect(await passwordMatches('correct horse', stored)).toBe(true);
    expect(await passwordMatches('correct horsf', stored)).toBe(false);
    expect(await passwordMatches('x', null)).toBe(false);
  });
  it('limits password tries per key', () => {
    const limiter = new TryLimiter(2, 1_000);
    expect([limiter.take('a', 0), limiter.take('a', 1), limiter.take('a', 2), limiter.take('b', 2)]).toEqual([
      true,
      true,
      false,
      true,
    ]);
    expect(limiter.take('a', 1_500)).toBe(true);
  });
  it('lowers a public page’s game server to the hard caps', () => {
    const settings = { command: ['node'], port: 9000, maxPlayers: 40, timeLimitSeconds: 7_200 };
    expect(capsFor(settings, 'public')).toEqual({
      maxPlayers: PUBLIC_MAX_PLAYERS,
      timeLimitSeconds: PUBLIC_MAX_SECONDS,
    });
    expect(capsFor(settings, 'password')).toEqual({ maxPlayers: 40, timeLimitSeconds: 7_200 });
  });
  it('refuses a command it will not run', () => {
    expect(checkCommand([])).not.toBeNull();
    expect(checkCommand(['node', 'a\0b'])).not.toBeNull();
    expect(checkCommand(['node', 'server.js'])).toBeNull();
  });
});

describe('headers', () => {
  it('never forwards the viewer’s credentials, and names the sandbox’s own host', () => {
    const headers = inboundHeaders(
      {
        cookie: 'app_refresh=x',
        authorization: 'Bearer y',
        'x-forwarded-for': '1.2.3.4',
        'x-cuck-forwarded-by': 'the-forwarder-mark',
        'x-cuck-hub-call': 'the-hub-secret',
        accept: 'text/html',
        host: 'hub',
      },
      5173,
    );
    expect(headers).toEqual({ accept: 'text/html', host: 'localhost:5173' });
  });
  it('drops cookies and the project’s own CORS, and puts the sandbox CSP on top', () => {
    const headers = outboundHeaders({
      'set-cookie': ['a=1'],
      'content-security-policy': 'default-src *',
      'access-control-allow-origin': 'https://evil.example',
      'access-control-allow-credentials': 'true',
      'content-type': 'text/html',
    });
    expect(headers['set-cookie']).toBeUndefined();
    expect(headers['access-control-allow-credentials']).toBeUndefined();
    expect(headers['access-control-allow-origin']).toBe('*');
    expect(headers['content-security-policy']).toBe(SANDBOX_CSP);
    expect(SANDBOX_CSP).not.toContain('allow-same-origin');
  });
  it('keeps redirects under the capability path, and never lets a header end the head', () => {
    expect(rewriteLocation('/login', '/pv/a/c/t/')).toBe('/pv/a/c/t/login');
    expect(rewriteLocation('//evil.example/', '/pv/a/c/t/')).toBe('//evil.example/');
    expect(serializeHead('HTTP/1.1 101 x', { a: 'ok', b: 'bad\r\nset-cookie: x' })).toBe(
      'HTTP/1.1 101 x\r\na: ok\r\n\r\n',
    );
  });
});

describe('a bundle on disk', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'cc-previews-'));
    await mkdir(path.join(dir, 'build', 'assets'), { recursive: true });
    await writeFile(path.join(dir, 'build', 'index.html'), '<p>hi</p>');
    await writeFile(path.join(dir, 'build', 'assets', 'a b.js'), 'x');
    await writeFile(path.join(dir, 'secret.txt'), 'no');
    await symlink(path.join(dir, 'secret.txt'), path.join(dir, 'build', 'link.txt'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('walks regular files only (a symlink is skipped)', async () => {
    const build = await walkBuild(path.join(dir, 'build'));
    expect(build.files.map((file) => file.path)).toEqual(['assets/a b.js', 'index.html']);
  });
  it('serves a file inside, decoded, and nothing outside', async () => {
    const root = path.join(dir, 'build');
    expect(await servedFile(root, '')).toBe(path.join(root, 'index.html'));
    expect(await servedFile(root, 'assets/a%20b.js')).toBe(path.join(root, 'assets', 'a b.js'));
    expect(await servedFile(root, '../secret.txt')).toBeNull();
    expect(await servedFile(root, '%2e%2e/secret.txt')).toBeNull();
    expect(await servedFile(root, 'assets%2f..%2f..%2fsecret.txt')).toBeNull();
    expect(await servedFile(root, 'link.txt')).toBeNull();
  });
  it('compares two manifests', () => {
    const a = [
      { path: 'index.html', size: 1, sha256: 'a' },
      { path: 'old.js', size: 1, sha256: 'b' },
      { path: 'same.css', size: 1, sha256: 'c' },
    ];
    const b = [
      { path: 'index.html', size: 1, sha256: 'z' },
      { path: 'new.js', size: 1, sha256: 'b' },
      { path: 'same.css', size: 1, sha256: 'c' },
    ];
    expect(compareManifests(a, b)).toEqual({
      added: ['new.js'],
      removed: ['old.js'],
      changed: ['index.html'],
      unchanged: 1,
    });
  });
});

describe('a published page read as a static host reads it (the Puzzle Site shape, 2026-11-29)', () => {
  // A published version folder holds the build's own files (Astro's dist/): pages as folders, a clean-URL page,
  // depth-relative links (`./approach` from the root page, `../approach` from inside approach/).
  let root: string;
  const BASE = 'https://preview.test/p/page-1/c/cap/';
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-published-'));
    for (const folder of ['_astro', 'approach', 'services']) await mkdir(path.join(root, folder), { recursive: true });
    await writeFile(path.join(root, 'index.html'), '<a href="./approach">Approach</a>');
    await writeFile(
      path.join(root, 'approach', 'index.html'),
      '<a href="../approach">Approach</a><a href="../">Home</a>',
    );
    await writeFile(path.join(root, 'contact.html'), '<p>contact</p>');
    await writeFile(path.join(root, '_astro', 'Base.css'), 'h1{}');
    await writeFile(path.join(root, 'services', 'notes.txt'), 'no page here');
    await writeFile(path.join(root, '..', `${path.basename(root)}-outside.html`), '<p>outside</p>');
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(path.join(root, '..', `${path.basename(root)}-outside.html`), { force: true });
  });
  const read = (rest: string) => staticTarget(rest, (p) => servedFile(root, p));
  /** Follows one link the way the browser does: resolve, read, and a folder's relative redirect to `<segment>/`. */
  const follow = async (link: string, from: string) => {
    const url = new URL(link, from);
    const rest = url.pathname.slice(new URL(BASE).pathname.length);
    const target = await read(rest);
    if (target.kind !== 'folder') return { url: url.href, target };
    const after = new URL(`${url.pathname.slice(url.pathname.lastIndexOf('/') + 1)}/`, url);
    return { url: after.href, target: await read(after.pathname.slice(new URL(BASE).pathname.length)) };
  };

  it('./approach from the root page and ../approach from inside it both land on approach/index.html', async () => {
    const fromRoot = await follow('./approach', BASE);
    expect(fromRoot).toEqual({
      url: `${BASE}approach/`,
      target: { kind: 'file', file: path.join(root, 'approach', 'index.html') },
    });
    const fromInside = await follow('../approach', `${BASE}approach/`);
    expect(fromInside).toEqual(fromRoot);
    expect((await follow('../', `${BASE}approach/`)).target).toEqual({
      kind: 'file',
      file: path.join(root, 'index.html'),
    });
  });

  it('answers a folder without its slash with the folder, a clean URL with its .html, a file with itself', async () => {
    expect(await read('approach')).toEqual({ kind: 'folder' });
    expect(await read('contact')).toEqual({ kind: 'file', file: path.join(root, 'contact.html') });
    expect(await read('_astro/Base.css')).toEqual({ kind: 'file', file: path.join(root, '_astro', 'Base.css') });
  });

  it('negative controls: a folder with no index.html, a missing page, a path out of the folder, a guarded serve', async () => {
    expect(await read('services')).toEqual({ kind: 'missing' });
    expect(await read('_astro')).toEqual({ kind: 'missing' });
    expect(await read('nope')).toEqual({ kind: 'missing' });
    expect(await read('approach/')).toEqual({ kind: 'file', file: path.join(root, 'approach', 'index.html') });
    expect(await read(`../${path.basename(root)}-outside`)).toEqual({ kind: 'missing' });
    expect(await read(`%2e%2e/${path.basename(root)}-outside`)).toEqual({ kind: 'missing' });
    // Every lookup goes through `serve`: one that refuses everything reaches nothing, folder or clean URL alike.
    expect(await staticTarget('approach', () => Promise.resolve(null))).toEqual({ kind: 'missing' });
    expect(await staticTarget('contact', () => Promise.resolve(null))).toEqual({ kind: 'missing' });
  });
});

describe('the landing a share link points at (A2c.5)', () => {
  it('names the page or the project in the Code tab’s open param, which the app parses back', () => {
    expect(landingTarget('p', PAGE)).toBe(`p:${PAGE}`);
    expect(landingLink('p', PAGE)).toBe(`/code?open=p:${PAGE}`);
    expect(landingLink('pv', PAGE)).toBe(`/code?open=pv:${PAGE}`);
  });
});

describe('what a pick says to its session (A2c.6)', () => {
  const option = { id: 'o2', title: 'Crossing docks', description: 'Two piers that cross.', pageId: null };
  it('carries the question, the option and its words, so the model needs nothing else', () => {
    const text = pickMessage('Which layout?', option);
    expect(text).toContain('Which layout?');
    expect(text).toContain('o2, Crossing docks');
    expect(text).toContain('Two piers that cross.');
  });
  it('leaves out a missing description, and links to the page by id', () => {
    expect(pickMessage('Q', { ...option, description: null })).not.toContain('—');
    expect(choicesPath('c-1')).toBe('/code?choices=c-1');
  });
});

describe('the real-GPU check’s instruments (A2c.3)', () => {
  const crc = (buffer: Buffer): number => {
    let c = 0xffffffff;
    for (const byte of buffer) {
      c ^= byte;
      for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  /** An 8-bit RGB PNG with filter 0 on every row; `pixel(x, y)` gives its colour. */
  const png = (width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Buffer => {
    const raw = Buffer.alloc(height * (width * 3 + 1));
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const at = y * (width * 3 + 1) + 1 + x * 3;
        const [r, g, b] = pixel(x, y);
        raw[at] = r;
        raw[at + 1] = g;
        raw[at + 2] = b;
      }
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8;
    header[9] = 2;
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]);
  };

  it('reads a blank page as one colour and a drawn one as many', () => {
    const blank = pngStats(png(120, 90, () => [17, 17, 17]));
    expect(blank).toMatchObject({ width: 120, height: 90, distinctColors: 1, drawnShare: 0 });
    const drawn = pngStats(png(120, 90, (x, y) => [x * 2, y * 2, (x + y) % 256]));
    expect(drawn.distinctColors).toBeGreaterThan(64);
    expect(drawn.drawnShare).toBeGreaterThan(0.2);
  });
  it('refuses what is not a PNG', () => {
    expect(() => pngStats(Buffer.from('not a png at all'))).toThrow('not a PNG');
  });
  it('flags software renderers, and an empty answer as unproven', () => {
    expect(
      classifyRenderer('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'),
    ).toBe('software');
    expect(classifyRenderer('llvmpipe (LLVM 15.0.7, 256 bits)')).toBe('software');
    expect(classifyRenderer('')).toBe('software');
    expect(classifyRenderer('ANGLE (NVIDIA, Vulkan 1.4.312 (NVIDIA GeForce RTX 3080 (0x00002216)), NVIDIA)')).toBe(
      'hardware',
    );
  });
});
