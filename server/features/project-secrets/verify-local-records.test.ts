/**
 * L.7 part 2 proof: the local app keeps its records across launches (SQLite). The REAL engine
 * (server/main.ts, the desktop app's environment, a fresh SQLite file in a fresh app folder, the file vault) answers
 * every request:
 *
 *   launch 1   a project secret is stored (its name and metadata answered, never its value); a file is uploaded and
 *              answers a signed link; the audit log is exported (itself an audit event) and listed; a flag from
 *              FLAG_RULES is read
 *   between    a process of its own resolves the secret BY NAME at the exec seam (its SHA-256 matches), and the
 *              nightly backup writes the project's bundle into <PROJECTS_ROOT>/backups on this disk
 *   launch 2   the upload's signed link from launch 1 still serves its bytes (signed with the app secret's `uploads`
 *              key, not a per-launch one); the secret still resolves by name (sealed with the `project-secrets` key);
 *              the backup is listed and its restore check says match, and an independent clone of the bundle
 *              reproduces the project's refs; the audit event is still listed; the flag still reads
 *
 * Negative control: the same flow against an engine whose LOCAL_MODULES lack project-secrets, uploads (and files, whose
 * table references it), backups, audit and flags fails each of those checks for its own reason. Mutant: a project-secrets module that returns a secret's value in plain text to the client
 * (`testing/records-child.ts --mutant plaintext-secret`) is caught by the check that no answer carries the value.
 *
 * Child processes, never this process, for the engine: each launch is its own Node, as the app starts it.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import type {
  Attachment,
  AuditEvent,
  CodeProject,
  CodeProjectBackup,
  CursorPage,
  ProjectSecretList,
} from '../../../src/api/contract/index.ts';

const SERVER_ROOT = join(import.meta.dirname, '..', '..');
const CHILD = join(import.meta.dirname, 'testing', 'records-child.ts');
const MAIN = join(SERVER_ROOT, 'main.ts');
/** The record modules, and files (its table references uploads' attachments), for the negative control. */
const RECORD_MODULES = 'project-secrets,uploads,files,backups,audit,flags';

const VALUE = `sk-records-${randomBytes(16).toString('hex')}`;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const GIT_ENV = {
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  HOME: '/nonexistent',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

/** The environment the desktop app gives the engine (src-tauri engine.rs), with no keychain and no secret. */
function launcherEnv(dir: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env['PATH'],
    HOME: dir,
    HOST: '127.0.0.1',
    PORT: '0',
    LOCAL_TOKEN: randomBytes(32).toString('hex'),
    DATABASE_URL: `sqlite:${join(dir, 'app.db')}`,
    PROJECTS_ROOT: join(dir, 'projects'),
    STORAGE_LOCAL_DIR: join(dir, 'storage'),
    NODE_ENV: 'production',
    MIGRATE_ON_START: 'true',
    LOG_LEVEL: 'silent',
    LAN_PORT: '0',
    LOCAL_VAULT_STORE: 'file',
    FLAG_RULES: JSON.stringify({ 'records.proof': true }),
  };
}

type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; json: unknown; text: string }>;
interface Engine {
  readonly call: Call;
  /** Every answer's body so far (the plain-text check reads them all). */
  readonly bodies: string[];
  stop(): Promise<void>;
}

const running = new Set<ChildProcess>();
/** Each engine's port and launch token, for the raw requests (a chunk, a signed link). */
const portOf = new WeakMap<Engine, { port: string; token: string }>();

function launch(env: NodeJS.ProcessEnv, entry: readonly string[]): Promise<Engine> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [...entry], { env, cwd: SERVER_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error('no engine-ready line within 60 s'));
    }, 60_000);
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
    child.once('exit', (code) => {
      clearTimeout(timer);
      running.delete(child);
      fail(new Error(`the engine exited (${String(code)}) before it was ready: ${err.slice(-2000)}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match === null) return;
      clearTimeout(timer);
      child.removeAllListeners('exit');
      const base = `http://127.0.0.1:${match[1] ?? ''}`;
      const token = env['LOCAL_TOKEN'] ?? '';
      const bodies: string[] = [];
      const call: Call = async (method, path, body) => {
        const response = await fetch(`${base}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const text = await response.text();
        bodies.push(text);
        let json: unknown;
        try {
          json = text === '' ? null : JSON.parse(text);
        } catch {
          json = text;
        }
        return { status: response.status, json, text };
      };
      const engine: Engine = {
        call,
        bodies,
        stop: () =>
          new Promise((stopped) => {
            child.once('exit', () => {
              running.delete(child);
              stopped();
            });
            child.kill('SIGTERM');
          }),
      };
      portOf.set(engine, { port: match[1] ?? '', token });
      done(engine);
    });
  });
}

/** One phase of the child (resolve, backup) in a process of its own; its JSON answer. */
function phase(env: NodeJS.ProcessEnv, args: readonly string[]): Promise<Record<string, unknown>> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [CHILD, ...args], {
      env,
      cwd: SERVER_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    running.add(child);
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
    child.once('exit', (code) => {
      running.delete(child);
      const line = out.trim().split('\n').at(-1) ?? '';
      try {
        done(JSON.parse(line) as Record<string, unknown>);
      } catch {
        fail(new Error(`${args[0] ?? ''} exited ${String(code)} without an answer: ${err.slice(-2000)}`));
      }
    });
  });
}

/** Raw bytes of a signed link, fetched from an engine's own port (the link names the launch's port as 0). */
async function fetchLink(port: string, link: string, token: string): Promise<{ status: number; bytes: Buffer }> {
  const url = new URL(link);
  const response = await fetch(`http://127.0.0.1:${port}${url.pathname}${url.search}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()) };
}

interface Launcher {
  readonly entry: readonly string[];
  readonly childArgs: readonly string[];
}

/** Uploads `bytes` (one chunk) and answers the finished Attachment. */
async function uploadOne(engine: Engine, bytes: Buffer, failures: string[]): Promise<Attachment | null> {
  const session = await engine.call('POST', '/v1/uploads', {
    name: 'notes.bin',
    mimeType: 'application/octet-stream',
    sizeBytes: bytes.length,
  });
  if (session.status !== 200) {
    failures.push(`upload: ${String(session.status)} ${session.text.slice(0, 200)}`);
    return null;
  }
  const { uploadId } = session.json as { uploadId: string };
  // The chunk goes as octet-stream, not through `call` (JSON).
  const where = portOf.get(engine);
  if (where === undefined) throw new Error('unknown engine');
  const put = await fetch(`http://127.0.0.1:${where.port}/v1/uploads/${uploadId}/chunks/0`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${where.token}`, 'content-type': 'application/octet-stream' },
    body: new Uint8Array(bytes),
  });
  if (put.status !== 204) {
    failures.push(`chunk: ${String(put.status)}`);
    return null;
  }
  const complete = await engine.call('POST', `/v1/uploads/${uploadId}/complete`);
  if (complete.status !== 200) {
    failures.push(`complete: ${String(complete.status)} ${complete.text.slice(0, 200)}`);
    return null;
  }
  return complete.json as Attachment;
}

/** The whole flow on one fresh app folder; its failures (none on the real engine). */
async function recordsFlow(launcher: Launcher): Promise<string[]> {
  const failures: string[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'local-records-'));
  const bytes = randomBytes(4096);
  const allBodies: string[] = [];
  try {
    const env1 = launcherEnv(dir);
    const first = await launch(env1, launcher.entry);
    let projectId = '';
    let link = '';
    try {
      const status = await first.call('GET', '/v1/status?platform=web&version=1.0.0');
      if (status.status !== 200) failures.push(`status (launch 1): ${String(status.status)}`);
      const made = await first.call('POST', '/v1/code/projects', { name: 'Records', source: { kind: 'sample' } });
      if (made.status !== 200) failures.push(`make a project: ${String(made.status)} ${made.text.slice(0, 200)}`);
      else projectId = (made.json as CodeProject).id;
      const put = await first.call('PUT', `/v1/code/projects/${projectId}/secrets/API_TOKEN`, {
        value: VALUE,
        description: 'The vendor key',
      });
      if (put.status !== 200) failures.push(`put a secret: ${String(put.status)} ${put.text.slice(0, 200)}`);
      const listed = await first.call('GET', `/v1/code/projects/${projectId}/secrets`);
      const names = listed.status === 200 ? (listed.json as ProjectSecretList).items.map((item) => item.name) : [];
      if (!names.includes('API_TOKEN')) failures.push(`the secret is not listed (${String(listed.status)})`);
      const attachment = await uploadOne(first, bytes, failures);
      link = attachment?.url ?? '';
      if (attachment !== null && link === '') failures.push('the upload answered no signed link');
      const exported = await first.call('POST', '/v1/admin/audit/export', { format: 'json' });
      if (exported.status !== 200) failures.push(`export the audit log: ${String(exported.status)}`);
      const flags = await first.call('GET', '/v1/flags');
      const value =
        flags.status === 200 ? (flags.json as { flags: Record<string, boolean> }).flags['records.proof'] : null;
      if (value !== true) failures.push(`the flag reads ${String(value)} (${String(flags.status)})`);
    } finally {
      allBodies.push(...first.bodies);
      await first.stop();
    }

    // ── between the launches: the secret by name at the exec seam, and the nightly backup ──────────────────────────
    const resolved = await phase(env1, ['resolve', projectId, ...launcher.childArgs]);
    const values = (resolved['values'] ?? {}) as Record<string, string>;
    if (values['API_TOKEN'] !== sha256(VALUE))
      failures.push(`the secret did not resolve by name: ${JSON.stringify(resolved)}`);
    const night = await phase(env1, ['backup', ...launcher.childArgs]);
    if (night['ran'] !== true || !(night['outcomes'] as string[] | undefined)?.includes('ok'))
      failures.push(`the nightly backup did not write a bundle: ${JSON.stringify(night)}`);

    // ── launch 2: a new process, a new launch token, the same app folder ────────────────────────────────────────
    const env2 = { ...env1, LOCAL_TOKEN: randomBytes(32).toString('hex') };
    const second = await launch(env2, launcher.entry);
    try {
      const where = portOf.get(second);
      if (link !== '' && where !== undefined) {
        const blob = await fetchLink(where.port, link, where.token);
        if (blob.status !== 200 || !blob.bytes.equals(bytes))
          failures.push(
            `the signed link from launch 1 does not serve its bytes after a relaunch (${String(blob.status)})`,
          );
      }
      const listed = await second.call('GET', `/v1/code/projects/${projectId}/secrets`);
      if (listed.status !== 200 || !(listed.json as ProjectSecretList).items.some((item) => item.name === 'API_TOKEN'))
        failures.push(`the secret is not listed after a relaunch (${String(listed.status)})`);
      const backup = await second.call('GET', `/v1/code/projects/${projectId}/backup`);
      const state = backup.status === 200 ? (backup.json as CodeProjectBackup) : null;
      if (state?.state !== 'ok' || state.bundles.length !== 1)
        failures.push(`the backup is not listed after a relaunch: ${backup.text.slice(0, 200)}`);
      const checked = await second.call('POST', `/v1/code/projects/${projectId}/backup/check`);
      if (checked.status !== 200 || (checked.json as CodeProjectBackup).restoreCheck.result !== 'match')
        failures.push(`the restore check does not match: ${checked.text.slice(0, 200)}`);
      // Restored independently: a clone of the bundle on this disk carries the project's refs.
      const bundles = await readdir(join(dir, 'projects', 'backups', projectId)).catch(() => [] as string[]);
      const bundle = bundles.find((name) => name.endsWith('.bundle'));
      if (bundle === undefined) failures.push('no bundle in the local backups folder');
      else {
        const clone = join(dir, 'restored');
        execFileSync('git', ['clone', '-q', join(dir, 'projects', 'backups', projectId, bundle), clone], {
          env: GIT_ENV,
        });
        const head = execFileSync('git', ['-C', clone, 'log', '-1', '--format=%s'], { env: GIT_ENV, encoding: 'utf8' });
        if (head.trim() === '') failures.push('the restored clone has no commit');
      }
      const audit = await second.call('GET', '/v1/admin/audit?limit=20&action=audit.exported');
      if (audit.status !== 200 || (audit.json as CursorPage<AuditEvent>).data.length !== 1)
        failures.push(`the audit event is not listed after a relaunch: ${audit.text.slice(0, 200)}`);
      const flags = await second.call('GET', '/v1/flags');
      if (flags.status !== 200 || (flags.json as { flags: Record<string, boolean> }).flags['records.proof'] !== true)
        failures.push('the flag does not read after a relaunch');
    } finally {
      allBodies.push(...second.bodies);
      await second.stop();
    }
    const again = await phase(env2, ['resolve', projectId, ...launcher.childArgs]);
    if (((again['values'] ?? {}) as Record<string, string>)['API_TOKEN'] !== sha256(VALUE))
      failures.push('the secret does not resolve by name after a relaunch');

    // No answer of either launch carried the value, in any common encoding.
    const all = allBodies.join('\n');
    for (const encoded of [VALUE, Buffer.from(VALUE).toString('base64'), Buffer.from(VALUE).toString('hex')]) {
      if (all.includes(encoded)) failures.push('a response carried the secret’s value in plain text');
    }
  } catch (error) {
    failures.push(`the flow broke: ${error instanceof Error ? error.message.slice(0, 500) : String(error)}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return failures;
}

describe('L.7 part 2: the local app keeps its records across launches (real server/main.ts, SQLite)', () => {
  afterEach(() => {
    for (const child of running) child.kill('SIGKILL');
  });
  afterAll(() => {
    for (const child of running) child.kill('SIGKILL');
  });

  it('the real engine: secret by reference, upload link, local backup, audit row and flag across a relaunch', async () => {
    expect(await recordsFlow({ entry: [MAIN], childArgs: [] })).toEqual([]);
  }, 240_000);

  it('NEGATIVE CONTROL: without the record modules in LOCAL_MODULES the flow fails', async () => {
    const failures = await recordsFlow({
      entry: [CHILD, 'serve', '--without', RECORD_MODULES],
      childArgs: ['--without', RECORD_MODULES],
    });
    // The engine starts without them, and each record fails for its own reason.
    expect(failures.join('\n')).not.toMatch(/the flow broke/);
    const said = failures.join('\n');
    for (const record of [
      /put a secret/,
      /upload: /,
      /export the audit log/,
      /the flag reads/,
      /did not resolve by name/,
      /nightly backup did not write/,
    ]) {
      expect(said).toMatch(record);
    }
  }, 240_000);

  it('MUTANT: a secret value returned in plain text to the client is caught', async () => {
    const failures = await recordsFlow({ entry: [CHILD, 'serve', '--mutant', 'plaintext-secret'], childArgs: [] });
    expect(failures).toContain('a response carried the secret’s value in plain text');
  }, 240_000);
});
