/**
 * Dev-server behaviour (the Phase-1 spike, kept as a regression test): the `\0virtual:brand-tokens.css`
 * module goes through Vite's CSS pipeline as a self-accepting style module; a token-only brand edit is a
 * CSS hot update, an identity edit is a full reload; generated files are served under /@brand/.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer, type HotPayload, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BrandConfig } from '../../brand/types.ts';
// The frozen reference brand, not the editable brand file: these tests exercise plugin mechanics.
import { brand as servedBrand } from '../../tests/fixtures/brands/reference.ts';
import { mustParseColor, toCssColor } from './color.ts';
import { brandPlugin } from './index.ts';

const repo = path.resolve(import.meta.dirname, '../..');
const temp = mkdtempSync(path.join(tmpdir(), 'brand-dev-'));
const brandFile = path.join(temp, 'brand.config.ts');
const TOKENS_URL = '/@id/__x00__virtual:brand-tokens.css';

function writeBrand(brand: BrandConfig): void {
  writeFileSync(brandFile, `export const brand = ${JSON.stringify(brand, null, 2)};\n`);
}

let server: ViteDevServer;
let http: Server;
let origin = '';
const sent: HotPayload[] = [];

beforeAll(async () => {
  writeBrand(servedBrand);
  server = await createServer({
    configFile: false,
    root: path.join(repo, 'tests/fixtures/brands/app'),
    logLevel: 'silent',
    plugins: [brandPlugin({ brandFile })],
    appType: 'custom',
    server: { middlewareMode: true, ws: false, watch: null },
  });
  // Record every HMR payload the client environment would push to browsers.
  const hot = server.environments.client.hot;
  const send = hot.send.bind(hot);
  hot.send = (payload: HotPayload) => {
    sent.push(payload);
    send(payload);
  };
  http = createHttpServer(server.middlewares);
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${String((http.address() as AddressInfo).port)}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    http.close(() => {
      resolve();
    });
  });
  await server.close();
  rmSync(temp, { recursive: true, force: true });
});

/** Edits the brand file and runs the same HMR path a file-watcher change would. */
async function editBrand(brand: BrandConfig): Promise<HotPayload[]> {
  sent.length = 0;
  writeBrand(brand);
  server.watcher.emit('change', brandFile);
  await expect.poll(() => sent.length, { timeout: 5_000 }).toBeGreaterThan(0);
  return [...sent];
}

describe('brand plugin in the dev server', () => {
  it('serves the tokens through the CSS pipeline as a self-accepting style module', async () => {
    // Load it the way the browser does: the entry's import is rewritten to the /@id/ URL, which is then fetched.
    const entry = await (await fetch(`${origin}/main.js`)).text();
    expect(entry).toContain(`import "${TOKENS_URL}"`);
    const css = await (await fetch(`${origin}${TOKENS_URL}`)).text();
    expect(css).toContain('__vite__updateStyle');
    expect(css).toContain('import.meta.hot.accept');
    const accent = servedBrand.color.accent;
    expect(css).toContain(
      `--color-accent: light-dark(${toCssColor(mustParseColor(accent.light))}, ${toCssColor(mustParseColor(accent.dark))})`,
    );
    expect(server.environments.client.moduleGraph.getModuleById('\0virtual:brand-tokens.css')?.isSelfAccepting).toBe(
      true,
    );
  });

  it('injects the brand head and serves generated files under /@brand/', async () => {
    const html = await server.transformIndexHtml(
      '/index.html',
      '<html><head><meta charset="utf-8"></head><body></body></html>',
    );
    const boot = /<script src="(\/@brand\/theme-boot\.js\?v=\w+)"><\/script>/.exec(html)?.[1];
    expect(boot).toBeDefined();
    const response = await fetch(`${origin}${boot ?? ''}`);
    expect(response.headers.get('content-type')).toContain('text/javascript');
    expect(await response.text()).toContain('"app.v1.theme"');
    const icon = await fetch(`${origin}/@brand/icon.svg`);
    expect(icon.headers.get('content-type')).toBe('image/svg+xml');
    expect(await icon.text()).toMatch(/^<svg /);
    const manifest = (await (await fetch(`${origin}/@brand/manifest.webmanifest`)).json()) as { name: string };
    expect(manifest.name).toBe(servedBrand.app.name);
    expect((await fetch(`${origin}/@brand/nope.js`)).status).toBe(404);
  });

  it('leaves HTML pages of other tools (e.g. the Vitest browser tester in node_modules) untouched', async () => {
    const page = '<html><head><title>Tester</title></head><body></body></html>';
    const tester = `/@fs${path.join(repo, 'node_modules/@vitest/browser/dist/client/tester/tester.html')}`;
    const html = await server.transformIndexHtml(tester, page);
    expect(html).not.toContain(servedBrand.app.name);
    expect(html).not.toContain('/@brand/');
  });

  it('hot-updates the token stylesheet (no reload) when only token values change', async () => {
    const payloads = await editBrand({
      ...servedBrand,
      space: { ...servedBrand.space, '4': '1.125rem' },
    });
    expect(payloads.some((payload) => payload.type === 'full-reload')).toBe(false);
    // The update must target exactly the tokens module, under the id its own hot context registered
    // (Vite 8's client wraps `\0` ids into /@id/__x00__… itself when re-importing).
    const served = await (await fetch(`${origin}${TOKENS_URL}`)).text();
    const hotId = /createHotContext\(("[^"]+")\)/.exec(served)?.[1];
    const update = payloads.find((payload) => payload.type === 'update');
    expect(update?.type === 'update' && update.updates.map((u) => [u.type, JSON.stringify(u.path)])).toEqual([
      ['js-update', hotId],
    ]);
    const css = await (await fetch(`${origin}${TOKENS_URL}`)).text();
    expect(css).toContain('--space-4: 1.125rem');
  });

  it('fully reloads when the change reaches index.html (identity, theme-color, art)', async () => {
    const payloads = await editBrand({ ...servedBrand, app: { ...servedBrand.app, name: 'Hot Swap' } });
    expect(payloads.map((payload) => payload.type)).toContain('full-reload');
    const html = await server.transformIndexHtml('/index.html', '<html><head></head><body></body></html>');
    expect(html).toContain('<title>Hot Swap</title>');
  });

  it('reports an invalid edit as an error overlay and recovers on the next valid edit', async () => {
    const broken = await editBrand({ ...servedBrand, app: { ...servedBrand.app, identifier: 'Not An Id' } });
    const error = broken.find((payload) => payload.type === 'error');
    expect(error?.type === 'error' && error.err.message).toMatch(/app\.identifier/);
    const fixed = await editBrand(servedBrand);
    expect(fixed.map((payload) => payload.type)).toContain('full-reload');
  });
});
