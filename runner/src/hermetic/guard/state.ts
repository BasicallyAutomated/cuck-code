/**
 * The in-process guard's state (A3.29): what the launcher declared (read once from the control variables), who the
 * running test is, and the one way a breach is written down. `record` holds Node's own `appendFileSync` from before
 * any guard is installed, so a guarded write can never refuse the breach log itself.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Breach, BreachKind } from '../types.ts';
import { CONTROL } from '../types.ts';

export interface GuardConfig {
  readonly log: string;
  readonly roots: readonly string[];
  readonly readable: readonly string[];
  readonly realHome: string;
  readonly hosts: readonly string[];
  /** host:port of the run's proxy relay, always reachable. */
  readonly proxy: string | null;
}

const list = (text: string | undefined): string[] => {
  if (text === undefined || text === '') return [];
  const value: unknown = JSON.parse(text);
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
};

/** The declared configuration, or null outside a hermetic run (the guard then installs nothing). */
export function readConfig(env: NodeJS.ProcessEnv): GuardConfig | null {
  const log = env[CONTROL.log];
  const realHome = env[CONTROL.home];
  if (log === undefined || log === '' || realHome === undefined || realHome === '') return null;
  return {
    log,
    roots: list(env[CONTROL.roots]).map((root) => path.resolve(root)),
    readable: list(env[CONTROL.readable]).map((root) => path.resolve(root)),
    realHome: path.resolve(realHome),
    hosts: list(env[CONTROL.hosts]),
    proxy: env[CONTROL.proxy] ?? null,
  };
}

/** Whether `target` is `root` or inside it (case-insensitive on Windows). */
export function within(target: string, root: string): boolean {
  const norm = (value: string) => (process.platform === 'win32' ? value.toLowerCase() : value);
  const relative = path.relative(norm(root), norm(target));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

interface VitestTask {
  readonly name?: string;
  readonly suite?: VitestTask;
  readonly file?: { readonly filepath?: string };
  readonly filepath?: string;
  readonly type?: string;
}

/** vitest's worker state names the running task; read lazily (it exists only inside a vitest worker). */
function vitestTask(): VitestTask | null {
  const state = (globalThis as { __vitest_worker__?: { current?: VitestTask } }).__vitest_worker__;
  return state?.current ?? null;
}

function vitestName(task: VitestTask): string | null {
  const names: string[] = [];
  for (let at: VitestTask | undefined = task; at !== undefined; at = at.suite) {
    if (at.type === 'suite' && at.suite === undefined && at.filepath !== undefined) break;
    if (at.name !== undefined && at.name !== '') names.unshift(at.name);
  }
  return names.length === 0 ? null : names.join(' › ');
}

/** The running test ("suite › case"), from node:test's hook (HERMETIC_TEST) or vitest's worker state. */
export function currentTest(): { readonly test: string | null; readonly file: string | null } {
  const task = vitestTask();
  if (task !== null) {
    return { test: vitestName(task), file: task.file?.filepath ?? task.filepath ?? null };
  }
  const named = process.env[CONTROL.test];
  const file = process.env[CONTROL.file] ?? process.argv[1] ?? null;
  return { test: named === undefined || named === '' ? null : named.replaceAll(' > ', ' › '), file };
}

const appendOriginal = fs.appendFileSync;

export function makeRecorder(config: GuardConfig): (kind: BreachKind, target: string) => void {
  return (kind, target) => {
    const { test, file } = currentTest();
    const breach: Breach = { kind, target: target.slice(0, 300), test, file, source: 'process' };
    try {
      appendOriginal(config.log, `${JSON.stringify(breach)}\n`);
    } catch {
      // The log is gone (the run is tearing down): the refusal itself still stands.
    }
  };
}

/** The error a refused call answers with (a test sees a normal permission or connection error). */
export function refusal(code: 'EACCES' | 'ECONNREFUSED', message: string, syscall: string): NodeJS.ErrnoException {
  const error: NodeJS.ErrnoException = new Error(`${code}: ${message}`);
  error.code = code;
  error.syscall = syscall;
  return error;
}
