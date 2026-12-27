/**
 * One engine per app folder (L.10), with real processes on a real app folder, the real engine (`buildApp` of
 * LOCAL_MODULES on the folder's SQLite file) and the real `cuck` command:
 *
 *  1. launcher A (`serve`) holds the folder, boots the engine, writes the attach file: 0600, naming A's pid;
 *  2. launcher B on the same folder attaches instead of booting: one engine (A's pid, A's token); the real
 *     `cuck serve` attaches too and exits;
 *  3. `cuck mcp` over stdio: initialize, tools/list and `whoami` reach A's engine (the engine's own MCP catalogue,
 *     L.5, with the launch token as the local person), and closing stdin leaves A running; the CLI's own client
 *     (`--server local`, with no flag: L.10 (4)) reaches it too;
 *  4. A SIGKILLed leaves its lock and attach file; launcher C takes the stale lock over and boots the next engine;
 *     stopped cleanly, C gives the folder back (no lock, no attach file).
 *
 *  5. a plain `cuck --server local -p` (no flag) boots `buildApp(LOCAL_MODULES)` in its own process and runs its turn
 *     there: the reply comes from the vendor through the engine, the session and its turn are rows of the app
 *     folder's database, the CLI's old `<state>/local.db` is never made, and the engine's log is a 0600 file in the
 *     app folder (with no key in it);
 *  6. an engine of another version holds the folder: `cuck serve` refuses to attach, says which versions, and leaves
 *     the running engine alone;
 *  7. a CLI with no server tree beside it (a bundle on its own) attaches to the running engine, and with none
 *     running says it carries none (and leaves no lock behind).
 *
 * Mutants, each caught by the check that names it: `noLock` (B boots a second engine beside A), `worldReadable`
 * (the attach file is written 0644) and `anyVersion` (B attaches to the engine of another version: check 6). The admission queues (the memory guard's, the fleet's) live in the engine's
 * process, so check 2 (every launcher reaches the one pid) is also the proof that they are single-process.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { LOCAL_USER_ID } from '../../../server/features/auth/local.ts';
import { startStandInVendor } from '../../../tests/e2e/code.agent-real.vendor.ts';
import { envName } from '../src/brand.ts';
import { connect } from '../src/connect.ts';
import { cliPaths } from '../src/paths.ts';
import { configureLocalEngine } from './local-engine-setup.ts';

const HERE = import.meta.dirname;
const LAUNCHER = path.join(HERE, 'fixtures', 'one-engine-launcher.ts');
const CLI = path.join(HERE, '..', 'src', 'cli.ts');
const POSIX = process.platform !== 'win32';

interface EngineLine {
  readonly role: 'holder' | 'attached';
  readonly pid: number;
  readonly port: number;
  readonly token: string;
}

interface Running {
  readonly child: ChildProcessWithoutNullStreams;
  stdout(): string;
  stderr(): string;
  exited: Promise<number | null>;
}

const temps: string[] = [];
const children = new Set<ChildProcessWithoutNullStreams>();

afterAll(async () => {
  for (const child of children) if (child.exitCode === null) child.kill('SIGKILL');
  for (const dir of temps) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function run(args: readonly string[], env: Record<string, string | undefined>, cwd?: string): Running {
  const child = spawn(process.execPath, args, {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...(cwd === undefined ? {} : { cwd }),
  });
  children.add(child);
  let out = '';
  let err = '';
  child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
  const exited = new Promise<number | null>((resolve) =>
    child.once('exit', (code) => {
      resolve(code);
    }),
  );
  return { child, stdout: () => out, stderr: () => err, exited };
}

async function until<T>(what: string, read: () => T | null | Promise<T | null>, ms = 60_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const engineOf = (launcher: Running): EngineLine | null => {
  const line = launcher
    .stderr()
    .split('\n')
    .find((text) => text.startsWith('ENGINE '));
  return line === undefined ? null : (JSON.parse(line.slice('ENGINE '.length)) as EngineLine);
};

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex').slice(0, 16);

async function folder(): Promise<{ readonly appDir: string; readonly env: Record<string, string | undefined> }> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'one-engine-'));
  temps.push(home);
  const appDir = path.join(home, 'app');
  return {
    appDir,
    env: {
      PATH: process.env['PATH'],
      HOME: home,
      [envName('APP_DIR')]: appDir,
      [envName('CONFIG_DIR')]: path.join(home, 'config'),
      [envName('STATE_DIR')]: path.join(home, 'state'),
      // The app secret in a 0600 file: a test never reaches the person's keychain.
      LOCAL_VAULT_STORE: 'file',
      NO_COLOR: '1',
    },
  };
}

interface AttachFile {
  readonly port: number;
  readonly token: string;
  readonly pid: number;
}

const readAttachFile = async (appDir: string): Promise<AttachFile | null> =>
  readFile(path.join(appDir, 'engine.attach.json'), 'utf8').then(
    (raw) => JSON.parse(raw) as AttachFile,
    () => null,
  );

const modeOf = async (file: string): Promise<number> => (await stat(file)).mode & 0o777;

/** Makes the running engine's attach file say another version (as an older desktop app's engine would). */
async function pretendOtherVersion(appDir: string): Promise<void> {
  const file = path.join(appDir, 'engine.attach.json');
  const info = JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
  await writeFile(file, `${JSON.stringify({ ...info, version: '0.0.0-other' })}\n`, { mode: 0o600 });
}

/** What the checks look at, for one run of launchers A and B on one folder (with or without a mutant). */
interface Observed {
  /** Launchers that booted an engine of their own. */
  readonly engines: number;
  /** Distinct engine pids the launchers reached. */
  readonly pids: number;
  /** Distinct tokens the launchers hold (as hashes). */
  readonly tokens: number;
  readonly attachMode: number;
}

async function launchPair(
  mutant: string,
): Promise<
  Observed & { readonly a: Running; readonly appDir: string; readonly env: Record<string, string | undefined> }
> {
  const { appDir, env } = await folder();
  const mutated = { ...env, ONE_ENGINE_MUTANT: mutant };
  const a = run([LAUNCHER, 'serve'], mutated);
  const engineA = await until('launcher A’s engine', () => engineOf(a));
  const b = run([LAUNCHER, 'serve'], mutated);
  const engineB = await until('launcher B’s engine', () => engineOf(b));
  const attachMode = POSIX ? await modeOf(path.join(appDir, 'engine.attach.json')) : 0o600;
  const engines = [engineA, engineB].filter((engine) => engine.role === 'holder').length;
  // B either attached (and exits) or booted its own: stop it in that case.
  if (engineB.role === 'holder') {
    b.child.kill('SIGTERM');
    await b.exited;
  } else expect(await b.exited).toBe(0);
  return {
    a,
    appDir,
    env,
    engines,
    pids: new Set([engineA.pid, engineB.pid]).size,
    tokens: new Set([engineA.token, engineB.token]).size,
    attachMode,
  };
}

/** Stops a `serve` launcher cleanly: SIGTERM, or on Windows (no catchable signal) the launcher's stdin line. */
async function stop(launcher: Running): Promise<number | null> {
  if (POSIX) launcher.child.kill('SIGTERM');
  else launcher.child.stdin.end('stop\n');
  return launcher.exited;
}

/** `cuck mcp` over stdio: one request per line, the answers by id. */
async function mcpSession(env: Record<string, string | undefined>): Promise<{
  readonly answers: Map<number, { result?: unknown; error?: unknown }>;
  readonly code: number | null;
  readonly engine: EngineLine | null;
}> {
  // The launcher runs `mcpMain` exactly as `cuck mcp` does, and says which engine it reached.
  const mcp = run([LAUNCHER, 'mcp'], env);
  const answers = new Map<number, { result?: unknown; error?: unknown }>();
  const send = (message: object): void => {
    mcp.child.stdin.write(`${JSON.stringify(message)}\n`);
  };
  const read = (id: number) => () => {
    for (const line of mcp.stdout().split('\n')) {
      if (line.trim() === '') continue;
      const message = JSON.parse(line) as { id?: number; result?: unknown; error?: unknown };
      if (message.id !== undefined) answers.set(message.id, message);
    }
    return answers.get(id) ?? null;
  };
  send({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'proof', version: '1' } },
  });
  await until('initialize', read(1));
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'whoami', arguments: {} } });
  await until('the tool answers', () => (read(2)() && read(3)() ? true : null));
  mcp.child.stdin.end();
  return { answers, code: await mcp.exited, engine: engineOf(mcp) };
}

describe('one engine per app folder', () => {
  it('a second launcher attaches, cuck mcp reaches the one engine, and a SIGKILLed holder is taken over', async () => {
    const pair = await launchPair('');
    const { a, appDir, env } = pair;
    const engineA = engineOf(a);
    // 1. A holds the folder: the attach file names A, 0600.
    expect(engineA?.role).toBe('holder');
    const attach = await readAttachFile(appDir);
    expect(attach?.pid).toBe(a.child.pid);
    expect(attach && hashOf(attach.token)).toBe(engineA?.token);
    if (POSIX) expect(pair.attachMode).toBe(0o600);
    // 2. One engine: B attached to A's pid with A's token.
    expect(pair.engines).toBe(1);
    expect(pair.pids).toBe(1);
    expect(pair.tokens).toBe(1);
    // The real command attaches too, and starts nothing.
    const real = run([CLI, 'serve'], env);
    expect(await real.exited).toBe(0);
    expect(real.stdout()).toContain(`pid ${String(a.child.pid)}`);

    // 3. `cuck mcp` over stdio, through A: the engine's real MCP catalogue (L.5), the launch token as the person.
    const mcp = await mcpSession(env);
    expect(mcp.code).toBe(0);
    expect(mcp.engine?.role).toBe('attached');
    expect(mcp.engine?.pid).toBe(a.child.pid);
    const tools = (mcp.answers.get(2)?.result as { tools: { name: string }[] }).tools.map((tool) => tool.name);
    expect(tools).toContain('whoami');
    const who = JSON.stringify(mcp.answers.get(3)?.result);
    expect(who).toContain(LOCAL_USER_ID);
    expect(a.child.exitCode).toBeNull();

    // The CLI's own client (`--server local`, no flag) reaches the same engine: a project made through one
    // connection is found through another.
    const one = await connect({ mock: false, server: 'local', paths: cliPaths(env), env });
    const made = await one.client.api.createCodeProject({ name: 'one-engine', source: { kind: 'empty' } });
    await one.dispose();
    const two = await connect({ mock: false, server: 'local', paths: cliPaths(env), env });
    expect((await two.client.api.getCodeProject(made.id)).name).toBe('one-engine');
    await two.dispose();
    expect(a.child.exitCode).toBeNull();

    // 4. SIGKILL A: its lock and attach file stay behind; C takes them over and boots the next engine.
    a.child.kill('SIGKILL');
    await a.exited;
    expect(existsSync(path.join(appDir, 'engine.lock'))).toBe(true);
    expect(existsSync(path.join(appDir, 'engine.attach.json'))).toBe(true);
    const c = run([LAUNCHER, 'serve'], env);
    const engineC = await until('launcher C’s engine', () => engineOf(c));
    expect(engineC.role).toBe('holder');
    expect(engineC.pid).toBe(c.child.pid);
    const lock = JSON.parse(await readFile(path.join(appDir, 'engine.lock'), 'utf8')) as { pid: number };
    expect(lock.pid).toBe(c.child.pid);
    expect((await readAttachFile(appDir))?.pid).toBe(c.child.pid);
    // Stopped cleanly, C gives the folder back.
    expect(await stop(c)).toBe(0);
    expect(existsSync(path.join(appDir, 'engine.lock'))).toBe(false);
    expect(existsSync(path.join(appDir, 'engine.attach.json'))).toBe(false);
  }, 180_000);

  it('a plain `cuck --server local -p` runs its turn on the app folder’s engine, with no flag and no local.db', async () => {
    const { appDir, env } = await folder();
    const key = `sk-one-engine-${String(process.pid)}-0123456789abcdef`;
    const vendor = await startStandInVendor(() => ({ text: 'hello from the engine' }));
    try {
      const home = env['HOME'] ?? '';
      const project = path.join(home, 'work');
      await mkdir(project, { recursive: true });
      await writeFile(path.join(project, 'README.md'), '# work\n');
      const keyed = { ...env, OPENAI_API_KEY: key, OPENAI_BASE_URL: vendor.baseUrl };
      // What the person sets once in Settings; then that engine stops, and the CLI below boots the next one itself.
      await configureLocalEngine(keyed, 'openai-compatible');
      const turn = run([CLI, '--server', 'local', '-p', 'say hello', '--output-format', 'json'], keyed, project);
      const code = await turn.exited;
      expect(code, turn.stderr()).toBe(0);
      const result = JSON.parse(turn.stdout()) as { subtype: string; result: string };
      expect(result.subtype).toBe('success');
      expect(result.result).toContain('hello from the engine');
      // The engine's router called the vendor with the environment's key.
      expect(vendor.requests.length).toBeGreaterThan(0);
      expect(vendor.requests.every((request) => request.authorization === `Bearer ${key}`)).toBe(true);
      // 5. The records are the engine's: the app folder's database holds the session (client-hosted) and its turn.
      const db = new DatabaseSync(path.join(appDir, 'cuck.db'), { readOnly: true });
      try {
        expect(db.prepare('select tool_host from agent_sessions').all()).toEqual([{ tool_host: 'client' }]);
        expect(db.prepare('select status from agent_turns').all()).toEqual([{ status: 'done' }]);
      } finally {
        db.close();
      }
      // …and the CLI's own database is never made (the old path writes it: local-db-migration.test.ts).
      expect(existsSync(path.join(home, 'state', 'local.db'))).toBe(false);
      // The engine logged to its file in the app folder (not the terminal), 0600, and never the key.
      const log = path.join(appDir, 'logs', 'engine.log');
      expect((await readFile(log, 'utf8')).length).toBeGreaterThan(0);
      if (POSIX) expect(await modeOf(log)).toBe(0o600);
      expect(await readFile(log, 'utf8')).not.toContain(key);
      expect(turn.stdout()).not.toContain('"level"');
      // The process gave the folder back.
      expect(existsSync(path.join(appDir, 'engine.lock'))).toBe(false);
    } finally {
      await vendor.close();
    }
  }, 180_000);

  it('a CLI with no server tree beside it attaches to the running engine, and with none running says so', async () => {
    const { appDir, env } = await folder();
    const bare = { ...env, [envName('ENGINE_ROOT')]: path.join(appDir, '..', 'no-tree-here') };
    // Nothing runs: it cannot boot one, and says where it looked.
    const alone = run([CLI, 'serve'], bare);
    expect(await alone.exited).toBe(1);
    expect(alone.stderr()).toContain('carries no engine');
    expect(existsSync(path.join(appDir, 'engine.lock'))).toBe(false);
    // A holds the folder: the bare CLI attaches to it.
    const a = run([LAUNCHER, 'serve'], env);
    await until('launcher A’s engine', () => engineOf(a));
    const attached = run([CLI, 'serve'], bare);
    expect(await attached.exited).toBe(0);
    expect(attached.stdout()).toContain(`pid ${String(a.child.pid)}`);
    expect(await stop(a)).toBe(0);
  }, 120_000);

  it('an engine of another version is refused, and left running (check 6)', async () => {
    const { appDir, env } = await folder();
    const a = run([LAUNCHER, 'serve'], env);
    await until('launcher A’s engine', () => engineOf(a));
    await pretendOtherVersion(appDir);
    const serve = run([CLI, 'serve'], env);
    expect(await serve.exited).toBe(1);
    expect(serve.stderr()).toContain('version 0.0.0-other');
    expect(serve.stderr()).toContain('do not work together');
    expect(a.child.exitCode).toBeNull();
    expect((await readAttachFile(appDir))?.pid).toBe(a.child.pid);
    expect(await stop(a)).toBe(0);
  }, 120_000);

  it('mutant anyVersion: a launcher attaches to an engine of another version (caught by check 6)', async () => {
    const { appDir, env } = await folder();
    const a = run([LAUNCHER, 'serve'], env);
    await until('launcher A’s engine', () => engineOf(a));
    await pretendOtherVersion(appDir);
    const b = run([LAUNCHER, 'serve'], { ...env, ONE_ENGINE_MUTANT: 'anyVersion' });
    const engineB = await until('launcher B’s engine', () => engineOf(b));
    expect(engineB.role).toBe('attached');
    expect(await b.exited).toBe(0);
    expect(await stop(a)).toBe(0);
  }, 120_000);

  it('mutant noLock: two engines start on one folder (caught by check 2)', async () => {
    const pair = await launchPair('noLock');
    expect(pair.engines).toBe(2);
    expect(pair.pids).toBe(2);
    expect(pair.tokens).toBe(2);
    await stop(pair.a);
  }, 120_000);

  it.runIf(POSIX)(
    'mutant worldReadable: the attach file is not 0600 (caught by check 1)',
    async () => {
      const pair = await launchPair('worldReadable');
      expect(pair.attachMode).not.toBe(0o600);
      expect(pair.attachMode & 0o004).toBe(0o004);
      await stop(pair.a);
    },
    120_000,
  );
});
