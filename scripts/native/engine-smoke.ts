/**
 * engine-smoke — runs a STAGED engine (scripts/native/engine-bundle.ts) the way the desktop app does
 * (src-tauri/src/engine.rs) and checks it, on whatever OS this runs on:
 *
 *   node scripts/native/engine-smoke.ts --node <the shipped runtime> --tree <the engine tree> [--data <dir>]
 *
 *  1. starts `<node> <tree>/boot.ts` with the launcher's environment (loopback, port 0, a 64-hex token);
 *  2. waits for `engine-ready port=<n>` on stdout (60 s: a first start runs the migrations);
 *  3. `/readyz` answers 200; `/v1/auth/session` answers the one local person with the token, and 401 without it,
 *     with a wrong one and under a foreign Host; a CORS preflight from the app's webview origin is let through and
 *     one from any other origin is not (the webview calls the engine across origins);
 *  4. closes its stdin, as a quitting (or crashed) app does, and checks it stops by itself and the port goes quiet.
 *
 * Prints one `engine-smoke: PASS ...` line (or FAIL with the reason) and exits 0/1. Content-free: no token is printed.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';

interface Answer {
  readonly status: number;
  readonly body: string;
  readonly allowOrigin: string | undefined;
}

/** The app's webview origin per OS, as the launcher passes it (src-tauri/src/engine.rs `WEBVIEW_ORIGIN`). */
const WEBVIEW_ORIGIN = process.platform === 'win32' ? 'http://tauri.localhost' : 'tauri://localhost';

function http(port: number, path: string, headers: Record<string, string>, method = 'GET'): Promise<Answer> {
  return new Promise((done, fail) => {
    const call = request({ host: '127.0.0.1', port, path, headers, method }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => {
        const allow = response.headers['access-control-allow-origin'];
        done({
          status: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString('utf8'),
          allowOrigin: Array.isArray(allow) ? allow.join(',') : allow,
        });
      });
    });
    call.setTimeout(10_000, () => call.destroy(new Error('timeout')));
    call.on('error', fail);
    call.end();
  });
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { node: { type: 'string' }, tree: { type: 'string' }, data: { type: 'string' } },
    strict: true,
  });
  if (!values.node || !values.tree) throw new Error('usage: engine-smoke.ts --node <runtime> --tree <engine tree>');
  const tree = resolve(values.tree);
  const data = values.data ?? mkdtempSync(join(tmpdir(), 'engine-smoke-'));
  const token = randomBytes(32).toString('hex');
  const started = Date.now();
  const child = spawn(resolve(values.node), [join(tree, 'boot.ts')], {
    cwd: tree,
    // stdin is the app's lifeline, as the launcher sets it up (ENGINE_PARENT_PIPE).
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    env: {
      ...process.env,
      // As the launcher: no SERVER_SECRET (the engine makes its app secret in the data folder's vault, L.2).
      SERVER_SECRET: undefined,
      HOST: '127.0.0.1',
      PORT: '0',
      LOCAL_TOKEN: token,
      DATABASE_URL: `sqlite:${join(data, 'engine.db')}`,
      PROJECTS_ROOT: join(data, 'projects'),
      NODE_ENV: 'production',
      MIGRATE_ON_START: 'true',
      ENGINE_PARENT_PIPE: '1',
      CORS_ORIGINS: WEBVIEW_ORIGIN,
    },
  });
  const stderr: string[] = [];
  child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk.toString('utf8')));
  const port = await new Promise<number>((done, fail) => {
    const timer = setTimeout(() => {
      fail(new Error('no engine-ready line within 60 s'));
    }, 60_000);
    child.on('exit', (code) => {
      const tail = stderr.join('').split('\n').slice(-15).join('\n');
      fail(new Error(`the engine exited (${String(code)}) before it was ready; its stderr ended:\n${tail}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match) {
        clearTimeout(timer);
        done(Number(match[1]));
      }
    });
  });
  const readyMs = Date.now() - started;
  try {
    const host = `127.0.0.1:${String(port)}`;
    const bearer = `Bearer ${token}`;
    const ready = await http(port, '/readyz', { host });
    if (ready.status !== 200) throw new Error(`/readyz answered ${String(ready.status)}`);
    const session = await http(port, '/v1/auth/session', { host, authorization: bearer });
    if (session.status !== 200) throw new Error(`/v1/auth/session with the token answered ${String(session.status)}`);
    const user = (JSON.parse(session.body) as { user?: { id?: unknown } }).user;
    if (typeof user?.id !== 'string') throw new Error('/v1/auth/session named no person');
    const refused = await Promise.all([
      http(port, '/v1/auth/session', { host }),
      http(port, '/v1/auth/session', { host, authorization: `Bearer ${'0'.repeat(64)}` }),
      http(port, '/v1/auth/session', { host: 'rebind.example.com', authorization: bearer }),
    ]);
    const statuses = refused.map((answer) => answer.status);
    if (!statuses.every((status) => status === 401)) throw new Error(`refusals answered ${statuses.join(',')}`);
    // The webview calls across origins (with the token, so the browser asks first): its own origin is let through,
    // any other page's is not.
    const preflight = (origin: string): Promise<Answer> =>
      http(
        port,
        '/v1/auth/session',
        { host, origin, 'access-control-request-method': 'GET', 'access-control-request-headers': 'authorization' },
        'OPTIONS',
      );
    const [own, foreign] = await Promise.all([preflight(WEBVIEW_ORIGIN), preflight('https://page.example')]);
    if (own.allowOrigin !== WEBVIEW_ORIGIN)
      throw new Error(`the webview's origin was not let through (${String(own.status)})`);
    if (foreign.allowOrigin !== undefined) throw new Error('a foreign origin was let through');
    // The app goes away: its end of the lifeline closes, and the engine must stop by itself.
    const stopped = Date.now();
    const exited = new Promise((done) => child.once('exit', done));
    child.stdin.end();
    const inTime = await Promise.race([
      exited.then(() => true),
      new Promise((done) => {
        setTimeout(() => {
          done(false);
        }, 15_000);
      }),
    ]);
    if (!inTime) throw new Error('the engine kept running after its lifeline closed');
    const stopMs = Date.now() - stopped;
    const gone = await http(port, '/readyz', { host }).then(
      () => false,
      () => true,
    );
    if (!gone) throw new Error('the port still answers after the engine was stopped');
    process.stdout.write(
      `engine-smoke: PASS platform=${process.platform}-${process.arch} ready_ms=${String(readyMs)} readyz=200 session=200 refused=${statuses.join(',')} cors=own-only stopped_on_lifeline_ms=${String(stopMs)}\n`,
    );
  } finally {
    if (child.exitCode === null) child.kill();
    if (!values.data) rmSync(data, { recursive: true, force: true, maxRetries: 5 });
  }
}

main().catch((error: unknown) => {
  process.stdout.write(`engine-smoke: FAIL ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
