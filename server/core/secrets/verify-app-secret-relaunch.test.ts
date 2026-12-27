/**
 * L.2 proof: the local engine keeps ONE app secret in the vault of its app folder, so what launch 1 signed or sealed,
 * launch 2 (a new process, the same folder) still verifies or opens: a share link, a webhook signature, an upload
 * reference and a project secret. Negative control: launch 2 with a per-launch SERVER_SECRET, as the desktop app gave
 * the engine before (src-tauri/src/engine.rs), fails every one. And the real engine (server/main.ts, the launcher's
 * environment, no SERVER_SECRET) starts twice on one folder and keeps the same 0600 vault file.
 *
 * Child processes, never this process: each launch is its own Node, as the app starts it. No session bus reaches a
 * child, so the file vault is used and the person's keychain is never touched.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_SECRET_FILE, APP_SECRET_MARKER } from './app-secret.ts';

const SERVER_ROOT = join(import.meta.dirname, '..', '..');
const CHILD = join(import.meta.dirname, 'testing', 'relaunch-child.ts');
const MAIN = join(SERVER_ROOT, 'main.ts');

/** The environment the desktop app gives the engine (engine.rs `engine_env`), with no keychain and no secret. */
function launcherEnv(dir: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env['PATH'],
    HOME: dir,
    HOST: '127.0.0.1',
    PORT: '0',
    LOCAL_TOKEN: randomBytes(32).toString('hex'),
    DATABASE_URL: `sqlite:${join(dir, 'cuck.db')}`,
    PROJECTS_ROOT: join(dir, 'projects'),
    NODE_ENV: 'production',
    MIGRATE_ON_START: 'true',
    LOG_LEVEL: 'silent',
    LAN_PORT: '0',
    // The file vault, so the proof is the same on every OS (a Windows shard would otherwise use Credential Manager).
    LOCAL_VAULT_STORE: 'file',
    ...extra,
  };
  return env;
}

function runChild(args: readonly string[], env: NodeJS.ProcessEnv): Promise<{ code: number | null; out: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [CHILD, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
    child.on('error', fail);
    child.on('exit', (code) => {
      if (code !== 0) fail(new Error(`launch exited ${String(code)}: ${err.slice(-2000)}`));
      else done({ code, out });
    });
  });
}

/** Starts server/main.ts as the app does, waits for its ready line, then stops it. */
function launchEngine(env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [MAIN], { env, cwd: SERVER_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error('no engine-ready line within 60 s'));
    }, 60_000);
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
    child.on('exit', (code) => {
      clearTimeout(timer);
      fail(new Error(`the engine exited (${String(code)}) before it was ready: ${err.slice(-2000)}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match === null) return;
      clearTimeout(timer);
      child.removeAllListeners('exit');
      child.once('exit', () => {
        done(Number(match[1]));
      });
      child.kill('SIGTERM');
    });
  });
}

/** 0600: only its owner reads it (POSIX; Windows has no such bits). */
async function expectOwnerOnly(path: string): Promise<void> {
  if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(0o600);
}

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
const scratch = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'app-secret-relaunch-'));
  dirs.push(dir);
  return dir;
};

describe('L.2: one app secret in the vault, across launches', () => {
  it('a share link, a webhook signature, an upload reference and a project secret from launch 1 still work in launch 2', async () => {
    const dir = await scratch();
    const artifacts = join(dir, 'artifacts.json');
    const made = await runChild(['make', artifacts], launcherEnv(dir));
    expect(JSON.parse(made.out)).toEqual({ made: true, store: 'file' });
    const vault = join(dir, APP_SECRET_FILE);
    const first = await readFile(vault, 'utf8');
    await expectOwnerOnly(vault);
    expect(JSON.parse(await readFile(join(dir, APP_SECRET_MARKER), 'utf8'))).toMatchObject({ v: 1, store: 'file' });

    const checked = await runChild(['check', artifacts], launcherEnv(dir));
    expect(JSON.parse(checked.out)).toEqual({
      share: true,
      webhook: true,
      upload: true,
      projectSecret: true,
      store: 'file',
    });
    expect(await readFile(vault, 'utf8')).toBe(first);
  }, 60_000);

  it('negative control: with a per-launch secret (the old engine.rs), launch 2 opens none of them', async () => {
    const dir = await scratch();
    const artifacts = join(dir, 'artifacts.json');
    const perLaunch = () => ({ SERVER_SECRET: randomBytes(32).toString('hex') });
    await runChild(['make', artifacts], launcherEnv(dir, perLaunch()));
    const checked = await runChild(['check', artifacts], launcherEnv(dir, perLaunch()));
    expect(JSON.parse(checked.out)).toEqual({
      share: false,
      webhook: false,
      upload: false,
      projectSecret: false,
      store: null,
    });
  }, 60_000);

  it('the real engine starts twice on one app folder with no SERVER_SECRET and keeps one 0600 vault file', async () => {
    const dir = await scratch();
    await launchEngine(launcherEnv(dir));
    const vault = join(dir, APP_SECRET_FILE);
    await expectOwnerOnly(vault);
    const first = await readFile(vault, 'utf8');
    await launchEngine(launcherEnv(dir));
    expect(await readFile(vault, 'utf8')).toBe(first);
    await expectOwnerOnly(vault);
  }, 150_000);
});
