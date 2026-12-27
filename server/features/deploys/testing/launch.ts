/**
 * Launches one local engine child for a deploys proof (./local-self-child.ts) and talks to it: its HTTP API with the
 * launch token, its stdin commands and its stdout lines. The same shape as ../verify-local-desk.test.ts's launcher.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { PERSON_PRESS_HEADER } from '../../../core/auth/person-press.ts';

/**
 * One HTTP call with the launch token. `press: true` adds the person's press key, which the child said on its pipe
 * (`engine-press key=…`, as server/main.ts says it to the desktop app): what the app's window sends. Without it the call
 * is what a session's own Bash could send (the launch token alone).
 */
export type Call = (
  method: string,
  path: string,
  body?: unknown,
  options?: { readonly press?: boolean },
) => Promise<{ status: number; json: unknown }>;
export type Line = Record<string, unknown>;

export interface Engine {
  readonly call: Call;
  /** The engine's port on loopback, and the launch token it was started with. */
  readonly port: string;
  readonly token: string;
  send(command: Record<string, string>): void;
  /** The first line (old or new) that `match` accepts, within `ms`. */
  line(match: (line: Line) => boolean, ms?: number): Promise<Line>;
  lines(): readonly Line[];
  stop(): Promise<void>;
}

export const SERVER_ROOT = join(import.meta.dirname, '..', '..', '..');
export const running = new Set<ChildProcess>();

export function launcherEnv(dir: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    PATH: process.env['PATH'],
    HOME: dir,
    HOST: '127.0.0.1',
    PORT: '0',
    LOCAL_TOKEN: randomBytes(32).toString('hex'),
    DATABASE_URL: `sqlite:${join(dir, 'app.db')}`,
    PROJECTS_ROOT: join(dir, 'projects'),
    NODE_ENV: 'production',
    MIGRATE_ON_START: 'true',
    LOG_LEVEL: 'silent',
    LAN_PORT: '0',
    LOCAL_VAULT_STORE: 'file',
    ...extra,
  };
}

export function launch(child: string, env: NodeJS.ProcessEnv, extra: readonly string[] = []): Promise<Engine> {
  return new Promise((done, fail) => {
    const proc = spawn(process.execPath, [child, ...extra], { env, cwd: SERVER_ROOT, stdio: ['pipe', 'pipe', 'pipe'] });
    running.add(proc);
    let err = '';
    const seen: Line[] = [];
    const waiters: { match: (line: Line) => boolean; resolve: (line: Line) => void }[] = [];
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      fail(new Error(`no engine-ready line within 60 s: ${err.slice(-2000)}`));
    }, 60_000);
    proc.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
    proc.once('exit', (code) => {
      clearTimeout(timer);
      running.delete(proc);
      fail(new Error(`the engine exited (${String(code)}) before it was ready: ${err.slice(-2000)}`));
    });
    let pressKey = '';
    createInterface({ input: proc.stdout }).on('line', (text) => {
      const press = /^engine-press key=([0-9a-f]+)\s*$/.exec(text);
      if (press !== null) {
        pressKey = press[1] ?? '';
        return;
      }
      const ready = /^engine-ready port=(\d+)\s*$/.exec(text);
      if (ready === null) {
        let parsed: Line;
        try {
          parsed = JSON.parse(text) as Line;
        } catch {
          return;
        }
        seen.push(parsed);
        for (const waiter of [...waiters])
          if (waiter.match(parsed)) {
            waiters.splice(waiters.indexOf(waiter), 1);
            waiter.resolve(parsed);
          }
        return;
      }
      clearTimeout(timer);
      proc.removeAllListeners('exit');
      const base = `http://127.0.0.1:${ready[1] ?? ''}`;
      const call: Call = async (method, path, body, options) => {
        const response = await fetch(`${base}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${env['LOCAL_TOKEN'] ?? ''}`,
            ...(options?.press === true ? { [PERSON_PRESS_HEADER]: pressKey } : {}),
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const raw = await response.text();
        return { status: response.status, json: raw === '' ? null : (JSON.parse(raw) as unknown) };
      };
      done({
        call,
        port: ready[1] ?? '',
        token: env['LOCAL_TOKEN'] ?? '',
        send: (command) => proc.stdin.write(`${JSON.stringify(command)}\n`),
        line: (match, ms = 20_000) =>
          new Promise((found, missed) => {
            const old = seen.find(match);
            if (old !== undefined) {
              found(old);
              return;
            }
            const waiter = { match, resolve: found };
            waiters.push(waiter);
            setTimeout(() => {
              const at = waiters.indexOf(waiter);
              if (at === -1) return;
              waiters.splice(at, 1);
              missed(new Error(`no matching line within ${String(ms)} ms; seen: ${JSON.stringify(seen).slice(-1500)}`));
            }, ms).unref();
          }),
        lines: () => seen,
        stop: () =>
          new Promise((stopped) => {
            proc.once('exit', () => {
              running.delete(proc);
              stopped();
            });
            proc.kill('SIGTERM');
          }),
      });
    });
  });
}
