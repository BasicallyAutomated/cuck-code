/**
 * The worker-side shooter program (A4.5's worker shooters; DESIGN § Machines view, multi-machine test runs): what a
 * test matrix runs IN a worker's sandbox to take one cell's screenshot. It ships with the server, not with the
 * worker's command line: the hub writes it into the lease's folder (`shooterScript()`: plain JavaScript, Node
 * built-ins only, because the sandbox has no network and none of the worker's files), the project's branch is cloned
 * beside it (protocol 1.3 `lane.clone`), and each shot is one `cmd.run` of it; the hub then reads the picture back
 * with `fs.read` and checks it against the size and SHA-256 the program reported (./worker-shooter.ts). So any
 * paired worker of protocol 1.3 with sandboxes shoots, whatever version its command line is.
 *
 * What a shot is: the page's folder served on a loopback port of the sandbox with the header set the hub sends (the
 * shipped one of a published build: an opaque origin), one fresh headless browser per shot with a profile of its own,
 * the viewport's size, reduced motion, and the browser's own screenshot of the loaded page after the settle time. The
 * browsers are whatever the sandbox's image has: Playwright's (`$PLAYWRIGHT_BROWSERS_PATH`, `/ms-playwright`) or the
 * system's. Chromium and Firefox take shots this way; WebKit has no command-line screenshot, so it is not offered.
 *
 * `shooterMain` is written in TypeScript and shipped as its own source text (`Function.prototype.toString`), so
 * everything it uses is inside it or handed to it: the Node built-ins arrive as an argument (`require` in the
 * shipped script; a test runner rewrites `import()` in a function's text, so the body never calls it), and it names
 * nothing at module level.
 */

/** The Node built-ins the program uses, handed to it (`require` in the shipped script). */
export interface ShooterBuiltins {
  readonly fs: typeof import('node:fs/promises');
  readonly fsSync: typeof import('node:fs');
  readonly http: typeof import('node:http');
  readonly childProcess: typeof import('node:child_process');
  readonly crypto: typeof import('node:crypto');
  readonly os: typeof import('node:os');
  readonly path: typeof import('node:path');
}

/** One shot, as the hub orders it (one base64url JSON argument, so nothing needs quoting in a shell). */
export interface ShootOrder {
  readonly kind: 'shoot';
  /**
   * The synced clone's folder NAME: the worker cloned the project's branch into `<data folder>/lanes/<lane>` of the
   * command's folder (protocol 1.3 `lane.clone`), and the data folder's name is the worker's own brand's.
   */
  readonly lane: string;
  /** The page, relative to `folder`. */
  readonly page: string;
  readonly browser: 'chromium' | 'firefox' | 'webkit';
  readonly width: number;
  readonly height: number;
  readonly settleMs: number;
  /** Where the PNG goes, relative to the command's folder. */
  readonly out: string;
  /** The response headers every served file carries. */
  readonly headers: Readonly<Record<string, string>>;
}

export interface ListOrder {
  readonly kind: 'list';
}

export interface FoundBrowser {
  readonly name: 'chromium' | 'firefox';
  readonly version: string;
}

/** What the program prints: one JSON line. */
export type ShooterReport =
  | { readonly ok: true; readonly kind: 'list'; readonly browsers: readonly FoundBrowser[] }
  | {
      readonly ok: true;
      readonly kind: 'shoot';
      readonly browser: string;
      readonly version: string;
      readonly width: number;
      readonly height: number;
      readonly bytes: number;
      readonly sha256: string;
      readonly out: string;
    }
  | { readonly ok: false; readonly reason: string };

/** The marker before the report line (a browser may print its own lines to stdout first). */
export const REPORT_MARKER = 'MATRIX-SHOOTER-REPORT ';

export const encodeOrder = (order: ShootOrder | ListOrder): string =>
  Buffer.from(JSON.stringify(order)).toString('base64url');

/** The report in a command's output, or null when it printed none. */
export function parseReport(stdout: string): ShooterReport | null {
  const line = stdout
    .split('\n')
    .reverse()
    .find((candidate) => candidate.startsWith(REPORT_MARKER));
  if (line === undefined) return null;
  try {
    const value = JSON.parse(line.slice(REPORT_MARKER.length)) as unknown;
    return typeof value === 'object' && value !== null && 'ok' in value ? (value as ShooterReport) : null;
  } catch {
    return null;
  }
}

/** The program. Self-contained: see the file's comment. Answers its exit code. */
export async function shooterMain(argv: readonly string[], builtins: ShooterBuiltins): Promise<number> {
  const { fs, os, path } = builtins;
  const { createReadStream } = builtins.fsSync;
  const { createServer } = builtins.http;
  const { spawn } = builtins.childProcess;
  const { createHash } = builtins.crypto;
  const marker = 'MATRIX-SHOOTER-REPORT ';
  const report = (value: unknown): void => {
    process.stdout.write(`\n${marker}${JSON.stringify(value)}\n`);
  };
  const exists = async (file: string): Promise<boolean> =>
    fs.stat(file).then(
      (info) => info.isFile(),
      () => false,
    );
  // A browser runs in a folder of its own (its profile's), so nothing it drops (a core file) lands in the project.
  const run = (
    file: string,
    args: readonly string[],
    timeoutMs: number,
    cwd: string = os.tmpdir(),
  ): Promise<{ readonly code: number | null; readonly out: string }> =>
    new Promise((resolve) => {
      const child = spawn(file, [...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } });
      let out = '';
      const keep = (chunk: Buffer): void => {
        out = (out + chunk.toString()).slice(-4000);
      };
      child.stdout.on('data', keep);
      child.stderr.on('data', keep);
      const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
      child.on('error', (error) => {
        clearTimeout(timer);
        resolve({ code: null, out: `${out}${error.message}` });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, out });
      });
    });
  const playwrightRoots = [
    process.env['PLAYWRIGHT_BROWSERS_PATH'],
    '/ms-playwright',
    path.join(os.homedir(), '.cache/ms-playwright'),
  ].filter((root): root is string => root !== undefined && root !== '' && root !== '0');
  /**
   * The browser's executable: Playwright's newest build first (Chromium's headless shell before the full browser:
   * measured 2026-11-17 in a network-less sandbox, the shell's `--screenshot` took 0.4 s where the full Chrome for
   * Testing never wrote one), then the system's.
   */
  const executable = async (name: 'chromium' | 'firefox'): Promise<string | null> => {
    const builds: readonly (readonly [string, readonly string[]])[] =
      name === 'chromium'
        ? [
            [
              'chromium_headless_shell-',
              ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux/headless_shell'],
            ],
            ['chromium-', ['chrome-linux64/chrome', 'chrome-linux/chrome']],
          ]
        : [['firefox-', ['firefox/firefox']]];
    for (const [prefix, files] of builds)
      for (const root of playwrightRoots) {
        const found = (await fs.readdir(root).catch((): string[] => []))
          .filter((entry) => entry.startsWith(prefix))
          .sort()
          .reverse();
        for (const build of found)
          for (const inner of files) {
            const file = path.join(root, build, ...inner.split('/'));
            if (await exists(file)) return file;
          }
      }
    const system =
      name === 'chromium'
        ? ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome']
        : ['/usr/bin/firefox', '/usr/bin/firefox-esr'];
    for (const file of system) if (await exists(file)) return file;
    return null;
  };
  const versionOf = async (file: string): Promise<string | null> => {
    const ran = await run(file, ['--version'], 20_000);
    const line = ran.out.trim().split('\n').at(-1)?.trim() ?? '';
    return ran.code === 0 && line !== '' ? line.slice(0, 120) : null;
  };
  let order: { readonly kind?: unknown } & Record<string, unknown>;
  try {
    order = JSON.parse(Buffer.from(argv[0] ?? '', 'base64url').toString('utf8')) as typeof order;
  } catch {
    report({ ok: false, reason: 'The order is not readable.' });
    return 2;
  }
  if (order.kind === 'list') {
    const browsers: { name: string; version: string }[] = [];
    for (const name of ['chromium', 'firefox'] as const) {
      const file = await executable(name);
      const version = file === null ? null : await versionOf(file);
      if (version !== null) browsers.push({ name, version });
    }
    report({ ok: true, kind: 'list', browsers });
    return 0;
  }
  if (order.kind !== 'shoot') {
    report({ ok: false, reason: 'Unknown order.' });
    return 2;
  }
  const shot = order as unknown as ShootOrder;
  if (shot.browser !== 'chromium' && shot.browser !== 'firefox') {
    report({ ok: false, reason: `No ${shot.browser} shooter in this sandbox.` });
    return 3;
  }
  const browserFile = await executable(shot.browser);
  if (browserFile === null) {
    report({ ok: false, reason: `No ${shot.browser} in this sandbox.` });
    return 3;
  }
  const version = (await versionOf(browserFile)) ?? shot.browser;
  // The synced clone (`<data folder>/lanes/<lane>`), never outside the command's folder (a symlink out is refused).
  const here = await fs.realpath('.');
  const inside = (candidate: string): boolean => candidate === here || candidate.startsWith(`${here}${path.sep}`);
  const lane = typeof shot.lane === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(shot.lane) ? shot.lane : null;
  let folder: string | null = null;
  if (lane !== null)
    for (const entry of await fs.readdir(here).catch((): string[] => [])) {
      const candidate = await fs.realpath(path.join(here, entry, 'lanes', lane)).catch(() => null);
      const info = candidate === null ? null : await fs.stat(candidate).catch(() => null);
      if (candidate !== null && inside(candidate) && info?.isDirectory() === true) {
        folder = candidate;
        break;
      }
    }
  if (folder === null) {
    report({ ok: false, reason: 'The synced copy of the project is not here.' });
    return 3;
  }
  const types: Readonly<Record<string, string>> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.wasm': 'application/wasm',
    '.woff2': 'font/woff2',
  };
  const root = folder;
  const server = createServer((request, response) => {
    void (async () => {
      const wanted = decodeURIComponent((request.url ?? '/').split('?')[0] ?? '/');
      const file = path.join(root, wanted.endsWith('/') ? `${wanted}index.html` : wanted);
      const real = await fs.realpath(file).catch(() => null);
      const info = real === null ? null : await fs.stat(real).catch(() => null);
      if (real === null || !real.startsWith(`${root}${path.sep}`) || info?.isFile() !== true) {
        response.writeHead(404, shot.headers).end();
        return;
      }
      response.writeHead(200, {
        ...shot.headers,
        'content-type': types[path.extname(real).toLowerCase()] ?? 'application/octet-stream',
        'content-length': String(info.size),
      });
      createReadStream(real).pipe(response);
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  const url = new URL(shot.page, `http://127.0.0.1:${String(port)}/`).href;
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'matrix-shot-'));
  const out = path.resolve(here, shot.out);
  try {
    if (!inside(path.dirname(out))) {
      report({ ok: false, reason: 'The picture’s place is not here.' });
      return 3;
    }
    await fs.mkdir(path.dirname(out), { recursive: true });
    await fs.rm(out, { force: true });
    const size = `${String(shot.width)},${String(shot.height)}`;
    const args =
      shot.browser === 'chromium'
        ? [
            // The headless shell is headless by itself; the full browser needs the flag.
            ...(path.basename(browserFile).includes('headless') ? [] : ['--headless=new']),
            '--no-sandbox',
            '--disable-gpu',
            '--disable-dev-shm-usage',
            '--no-first-run',
            '--no-default-browser-check',
            '--hide-scrollbars',
            '--force-device-scale-factor=1',
            '--force-prefers-reduced-motion',
            `--user-data-dir=${profile}`,
            `--window-size=${size}`,
            `--virtual-time-budget=${String(Math.max(shot.settleMs, 100))}`,
            `--screenshot=${out}`,
            url,
          ]
        : ['--headless', '--no-remote', '--profile', profile, `--window-size=${size}`, '--screenshot', out, url];
    const ran = await run(browserFile, args, 90_000, profile);
    if (!(await exists(out))) {
      report({
        ok: false,
        reason:
          `${shot.browser} took no picture (exit ${String(ran.code)}): ${ran.out.trim().split('\n').at(-1) ?? ''}`.slice(
            0,
            300,
          ),
      });
      return 4;
    }
    const png = await fs.readFile(out);
    const isPng = png.length > 24 && png.readUInt32BE(0) === 0x89504e47;
    if (!isPng) {
      report({ ok: false, reason: `${shot.browser} wrote something that is not a PNG.` });
      return 4;
    }
    report({
      ok: true,
      kind: 'shoot',
      browser: shot.browser,
      version,
      width: png.readUInt32BE(16),
      height: png.readUInt32BE(20),
      bytes: png.length,
      sha256: createHash('sha256').update(png).digest('hex'),
      out: shot.out,
    });
    return 0;
  } finally {
    server.closeAllConnections();
    server.close();
    await fs.rm(profile, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * The program as the hub writes it into the sandbox. `__name` is defined because a build that keeps function names
 * (esbuild's `keepNames`) calls it inside the stringified body.
 */
export function shooterScript(): string {
  return [
    '// Written by the hub for one test matrix (the worker shooter); removed when the matrix ends.',
    'const __name = (target) => target;',
    `const main = ${shooterMain.toString()};`,
    "const builtins = { fs: require('node:fs/promises'), fsSync: require('node:fs'), http: require('node:http'), childProcess: require('node:child_process'), crypto: require('node:crypto'), os: require('node:os'), path: require('node:path') };",
    'main(process.argv.slice(2), builtins).then((code) => { process.exitCode = code; }, (error) => {',
    `  process.stdout.write('\\n${REPORT_MARKER}' + JSON.stringify({ ok: false, reason: String(error && error.message || error).slice(0, 300) }) + '\\n');`,
    '  process.exitCode = 1;',
    '});',
    '',
  ].join('\n');
}
