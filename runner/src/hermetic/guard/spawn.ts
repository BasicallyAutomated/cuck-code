/**
 * The process guard (A3.29): a spawn that would open a browser or a desktop app (./../openers.ts) never runs. It is
 * written down with the running test, and the caller gets a harmless process that exits 0 (as an opener does once
 * it has handed the URL to a browser), so the code under test carries on. Every other spawn goes ahead with the
 * run's control variables carried into its environment, even when the caller built one of its own, so a grandchild
 * is guarded and attributed too.
 */
import childProcess from 'node:child_process';
import path from 'node:path';
import { openerTarget } from '../openers.ts';
import type { BreachKind } from '../types.ts';
import { CONTROL, CONTROL_NAMES } from '../types.ts';
import { currentTest } from './state.ts';

type Recorder = (kind: BreachKind, target: string) => void;
type Table = Record<string, unknown>;

interface Options {
  env?: NodeJS.ProcessEnv;
  shell?: unknown;
  encoding?: unknown;
}

/** The control variables, the test running now and the guard's NODE_OPTIONS, carried into a caller's own env. */
export function carryControl(env: NodeJS.ProcessEnv, own: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const name of CONTROL_NAMES) if (own[name] !== undefined) out[name] = own[name];
  const { test, file } = currentTest();
  if (test !== null) out[CONTROL.test] = test;
  if (file !== null) out[CONTROL.file] = file;
  const preload = own[CONTROL.preload];
  const theirs = out['NODE_OPTIONS'] ?? '';
  const ours = (own['NODE_OPTIONS'] ?? '').split(/\s+/).find((flag) => flag.startsWith('--import='));
  if (preload !== undefined && ours !== undefined && !theirs.includes(ours)) {
    out['NODE_OPTIONS'] = `${ours} ${theirs}`.trim();
  }
  const browser = own['BROWSER'];
  const key = 'PATH' in out || !('Path' in out) ? 'PATH' : 'Path';
  if (browser !== undefined) {
    const shims = path.dirname(browser);
    const current = out[key] ?? '';
    if (!current.split(path.delimiter).includes(shims)) out[key] = [shims, current].join(path.delimiter);
    out['BROWSER'] ??= browser;
  }
  return out;
}

/** Splits `(command, args?, options?)` the way child_process does. */
function parts(args: readonly unknown[]): {
  command: string;
  argv: string[];
  options: Options | undefined;
  at: number;
} {
  const command = typeof args[0] === 'string' ? args[0] : '';
  const argv = Array.isArray(args[1]) ? (args[1] as unknown[]).map(String) : [];
  const at = Array.isArray(args[1]) ? 2 : 1;
  const candidate = args[at];
  const options = typeof candidate === 'object' && candidate !== null ? (candidate as Options) : undefined;
  return { command, argv, options, at };
}

const noop = (spawn: typeof childProcess.spawn) => spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });

export function guardSpawns(record: Recorder): void {
  const table = childProcess as unknown as Table;
  const spawn = childProcess.spawn;
  const kinds: Readonly<Record<string, 'line' | 'file'>> = {
    spawn: 'file',
    spawnSync: 'file',
    execFile: 'file',
    execFileSync: 'file',
    exec: 'line',
    execSync: 'line',
    fork: 'file',
  };
  for (const [name, form] of Object.entries(kinds)) {
    const original = table[name];
    if (typeof original !== 'function') continue;
    const guarded = function (this: unknown, ...args: unknown[]): unknown {
      const { command, argv, options, at } = parts(args);
      const shell = form === 'line' || (options?.shell !== undefined && options.shell !== false);
      const target = name === 'fork' ? null : openerTarget(command, argv, shell);
      if (target === null) {
        const next = [...args];
        if (form === 'line' && options === undefined) next.splice(1, 0, { env: carryControl(process.env) });
        else if (options === undefined) next.splice(at, 0, { env: carryControl(process.env) });
        else next[at] = { ...options, env: carryControl(options.env ?? process.env) };
        // exec(cmd, callback): the inserted options go before the callback.
        return Reflect.apply(original, this, next);
      }
      record('browser', target);
      const text = options?.encoding !== undefined && options.encoding !== 'buffer';
      const empty = text ? '' : Buffer.alloc(0);
      if (name === 'spawnSync') {
        return { pid: 0, status: 0, signal: null, output: [null, empty, empty], stdout: empty, stderr: empty };
      }
      if (name === 'execSync' || name === 'execFileSync') return empty;
      const callback = args.find((arg): arg is (...a: unknown[]) => void => typeof arg === 'function');
      if (callback !== undefined) {
        process.nextTick(() => {
          callback(null, empty, empty);
        });
      }
      return noop(spawn);
    };
    table[name] = guarded;
  }
}
