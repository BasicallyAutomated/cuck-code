/** Test helpers: a private config, state and app folder per test, captured output, and output normalization for snapshots. */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { envName } from '../src/brand.ts';
import type { MainIo } from '../src/main.ts';

export interface TestEnv {
  readonly dir: string;
  readonly env: Record<string, string | undefined>;
  /** Folders to remove at the end (mock workspaces the runs reported). */
  readonly cleanup: string[];
  dispose(): Promise<void>;
}

export async function testEnv(extra: Record<string, string | undefined> = {}): Promise<TestEnv> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cli-test-'));
  const cleanup: string[] = [dir];
  return {
    dir,
    env: {
      PATH: process.env['PATH'],
      HOME: dir,
      [envName('CONFIG_DIR')]: path.join(dir, 'config'),
      [envName('STATE_DIR')]: path.join(dir, 'state'),
      // The app folder (the engine's database, its vault marker, its log): never the person's real one.
      [envName('APP_DIR')]: path.join(dir, 'app'),
      // An engine booted by a test keeps its app secret in a 0600 file: never the person's keychain.
      LOCAL_VAULT_STORE: 'file',
      NO_COLOR: '1',
      ...extra,
    },
    cleanup,
    async dispose() {
      // A write the runtime still had in flight can land while the folder is removed (ENOTEMPTY): retry it.
      for (const folder of cleanup) await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    },
  };
}

export interface CapturedIo extends MainIo {
  stdoutText(): string;
  stderrText(): string;
}

export function captureIo(env: Record<string, string | undefined>, cwd: string, stdinText = ''): CapturedIo {
  let out = '';
  let err = '';
  const stdin = new PassThrough();
  stdin.end(stdinText);
  return {
    env,
    cwd,
    stdin,
    stdout: { write: (text: string) => (out += text), isTTY: false },
    stderr: { write: (text: string) => (err += text), isTTY: false },
    stdoutText: () => out,
    stderrText: () => err,
  };
}

/** The mock workspace folder a run reported on stderr (POSIX or Windows path). */
export function mockRootOf(stderr: string): string {
  return /((?:[A-Za-z]:)?[\\/][^\s]*-mock-[A-Za-z0-9]+)/.exec(stderr)?.[1] ?? '';
}

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g;

/** Replaces what differs between runs (ids, times, temp paths, durations) with stable markers. */
export function normalize(value: unknown, root: string): unknown {
  if (typeof value === 'string') {
    return value
      .replaceAll(root, '<root>')
      .replaceAll(UUID, '<id>')
      .replaceAll(/\bcp-[a-z0-9]+-\d+\b/g, '<checkpoint>')
      .replaceAll(/\bmock-[0-9a-f]{8}\b/g, '<session>')
      .replaceAll(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, '<time>')
      .replaceAll(/duration_ms:? [\d.]+/g, 'duration_ms <n>');
  }
  if (Array.isArray(value)) return value.map((item) => normalize(item, root));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        key === 'durationMs' && typeof item === 'number' ? 0 : normalize(item, root),
      ]),
    );
  }
  return value;
}

/** Polls until `check` passes (or fails with its last error). */
export async function eventually(check: () => void, timeoutMs = 10_000): Promise<void> {
  const started = Date.now();
  for (;;) {
    try {
      check();
      return;
    } catch (error) {
      if (Date.now() - started > timeoutMs) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}
