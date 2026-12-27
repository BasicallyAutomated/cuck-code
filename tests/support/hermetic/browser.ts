/**
 * The fake browser opener (A3.29): a test that exercises code which opens a browser installs this instead of letting
 * it reach a desktop. In this process, a spawn of an opener (xdg-open, open, start, rundll32 url.dll, a browser
 * binary: runner/src/hermetic/openers.ts) is answered by a process that exits 0 and its target is recorded; for
 * child processes, recording shims go first on PATH and in BROWSER. `opened()` lists both, so a test can say
 * "the link was printed, never opened" (`[]`) or "it opened exactly this page".
 *
 * Inside a hermetic run an open through the fake is the test's own business, never a breach.
 */
import childProcess from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { openerTarget } from '../../../runner/src/hermetic/openers.ts';
import { writeShims } from '../../../runner/src/hermetic/shims.ts';

const LOG_VAR = 'FAKE_BROWSER_LOG';
const FUNCTIONS = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync'] as const;

export interface FakeBrowser {
  /** Every target an opener was asked to open, in order (this process first, then child processes). */
  opened(): Promise<readonly string[]>;
  restore(): Promise<void>;
}

export async function fakeBrowser(): Promise<FakeBrowser> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'fake-browser-'));
  const log = path.join(dir, 'opened.log');
  await writeShims(path.join(dir, 'bin'), LOG_VAR);
  const inProcess: string[] = [];
  const table = childProcess as unknown as Record<string, unknown>;
  const saved = new Map<string, unknown>(FUNCTIONS.map((name) => [name, table[name]]));
  const spawn = childProcess.spawn;
  const savedEnv = { PATH: process.env['PATH'], BROWSER: process.env['BROWSER'], [LOG_VAR]: process.env[LOG_VAR] };

  for (const name of FUNCTIONS) {
    const original = saved.get(name);
    if (typeof original !== 'function') continue;
    table[name] = function (this: unknown, ...args: unknown[]): unknown {
      const command = typeof args[0] === 'string' ? args[0] : '';
      const argv = Array.isArray(args[1]) ? (args[1] as unknown[]).map(String) : [];
      const options = args.find((arg): arg is { shell?: unknown } => typeof arg === 'object' && arg !== null);
      const shell = name === 'exec' || name === 'execSync' || (options?.shell !== undefined && options.shell !== false);
      const target = openerTarget(command, argv, shell);
      if (target === null) return Reflect.apply(original, this, args) as unknown;
      inProcess.push(target);
      if (name === 'spawnSync') return { pid: 0, status: 0, signal: null, output: [], stdout: '', stderr: '' };
      if (name === 'execSync' || name === 'execFileSync') return '';
      const callback = args.find((arg): arg is (...a: unknown[]) => void => typeof arg === 'function');
      if (callback !== undefined) {
        process.nextTick(() => {
          callback(null, '', '');
        });
      }
      return spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
    };
  }
  syncBuiltinESMExports();
  process.env['PATH'] = [path.join(dir, 'bin'), process.env['PATH'] ?? ''].join(path.delimiter);
  process.env['BROWSER'] = path.join(dir, 'bin', process.platform === 'win32' ? 'xdg-open.cmd' : 'xdg-open');
  process.env[LOG_VAR] = log;

  return {
    async opened() {
      const text = await readFile(log, 'utf8').catch(() => '');
      const children = text
        .split('\n')
        .filter((line) => line.startsWith('shim\t'))
        .map((line) => (line.split('\t')[4] ?? '').trim());
      return [...inProcess, ...children];
    },
    async restore() {
      for (const [name, original] of saved) table[name] = original;
      syncBuiltinESMExports();
      for (const [name, value] of Object.entries(savedEnv)) {
        if (value === undefined) Reflect.deleteProperty(process.env, name);
        else process.env[name] = value;
      }
      await rm(dir, { recursive: true, force: true });
    },
  };
}
