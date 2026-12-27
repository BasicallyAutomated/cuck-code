/**
 * The file guard (A3.29): every `node:fs` call that writes, and every one that reads file contents, is checked
 * against the run's roots before it runs. A write outside the run's folder (the cwd, the run folder, a declared git
 * directory) and a read of the real home (outside those roots and the declared readable folders) are breaches: the
 * call is refused with EACCES and the breach is written down with the running test. A read counts when it reaches the
 * home's dot-folders and dotfiles (where credentials live). A namespaced run also hides the whole home from every
 * other program (./../isolation.ts); this guard is what NAMES the test.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BreachKind } from '../types.ts';
import { refusal, within, type GuardConfig } from './state.ts';

type Style = 'sync' | 'callback' | 'promise';
type Access = 'write' | 'read';
type Recorder = (kind: BreachKind, target: string) => void;

/** name → which arguments are paths, and what each one does. */
const CALLS: Readonly<Partial<Record<string, readonly (readonly [number, Access])[]>>> = {
  writeFile: [[0, 'write']],
  appendFile: [[0, 'write']],
  mkdir: [[0, 'write']],
  mkdtemp: [[0, 'write']],
  rm: [[0, 'write']],
  rmdir: [[0, 'write']],
  unlink: [[0, 'write']],
  truncate: [[0, 'write']],
  chmod: [[0, 'write']],
  chown: [[0, 'write']],
  utimes: [[0, 'write']],
  rename: [
    [0, 'write'],
    [1, 'write'],
  ],
  copyFile: [
    [0, 'read'],
    [1, 'write'],
  ],
  cp: [
    [0, 'read'],
    [1, 'write'],
  ],
  symlink: [[1, 'write']],
  link: [[1, 'write']],
  readFile: [[0, 'read']],
  readdir: [[0, 'read']],
  opendir: [[0, 'read']],
};

const WRITE_FLAGS = fs.constants.O_WRONLY | fs.constants.O_RDWR | fs.constants.O_CREAT | fs.constants.O_APPEND;

function opensForWrite(flags: unknown): boolean {
  if (typeof flags === 'string') return /[wa+]/.test(flags);
  if (typeof flags === 'number') return (flags & WRITE_FLAGS) !== 0;
  return false;
}

/** A path argument as an absolute path, or null for a descriptor or a file handle (already opened, already checked). */
function asPath(value: unknown): string | null {
  if (typeof value === 'string') return path.resolve(value);
  if (value instanceof URL) return value.protocol === 'file:' ? path.resolve(fileURLToPath(value)) : null;
  if (Buffer.isBuffer(value)) return path.resolve(value.toString('utf8'));
  return null;
}

const DEVICE = /^(\/dev\/|\/proc\/self\/fd\/|\\\\\.\\|nul$)/i;

/** The breach a call would be, or null when it may go ahead. */
export function judge(config: GuardConfig, target: string, access: Access): BreachKind | null {
  if (DEVICE.test(target) || config.roots.some((root) => within(target, root))) return null;
  const inHome = within(target, config.realHome);
  if (access === 'write') return inHome ? 'home-write' : 'write';
  if (!inHome || config.readable.some((root) => within(target, root))) return null;
  // The home's dot-folders and dotfiles hold the credentials (.ssh, .aws, .config, .npmrc, .gitconfig): a project
  // folder elsewhere in it (a parent package.json a resolver looks for) is not a breach outside a namespace.
  const first = path.relative(config.realHome, target).split(/[\\/]/)[0] ?? '';
  return first.startsWith('.') ? 'home-read' : null;
}

function checkArgs(
  config: GuardConfig,
  name: string,
  args: readonly unknown[],
): { readonly kind: BreachKind; readonly target: string } | null {
  const spots: readonly (readonly [number, Access])[] =
    name === 'open' || name === 'createWriteStream' || name === 'createReadStream'
      ? [[0, name === 'createWriteStream' || (name === 'open' && opensForWrite(args[1])) ? 'write' : 'read']]
      : (CALLS[name] ?? []);
  for (const [index, access] of spots) {
    const target = asPath(args[index]);
    if (target === null) continue;
    const kind = judge(config, target, access);
    if (kind !== null) return { kind, target };
  }
  return null;
}

function wrap(owner: object, key: string, name: string, style: Style, config: GuardConfig, record: Recorder): void {
  const table = owner as Record<string, unknown>;
  const original = table[key];
  if (typeof original !== 'function') return;
  const guarded = function (this: unknown, ...args: unknown[]): unknown {
    const breach = checkArgs(config, name, args);
    if (breach === null) return Reflect.apply(original, this, args);
    record(breach.kind, breach.target);
    const error = refusal('EACCES', `a hermetic run may not touch ${breach.target}`, name);
    if (style === 'promise') return Promise.reject(error);
    const callback = args.at(-1);
    if (style === 'callback' && typeof callback === 'function') {
      process.nextTick(() => {
        Reflect.apply(callback, undefined, [error]);
      });
      return undefined;
    }
    throw error;
  };
  Object.defineProperty(guarded, 'name', { value: (original as { name: string }).name });
  table[key] = guarded;
}

/** Installs the guard on `node:fs` and `node:fs/promises` (the caller syncs the ESM bindings after). */
export function guardFiles(config: GuardConfig, record: Recorder): void {
  const names = [...Object.keys(CALLS), 'open'];
  for (const name of names) {
    wrap(fs, name, name, 'callback', config, record);
    wrap(fs, `${name}Sync`, name, 'sync', config, record);
    wrap(fs.promises, name, name, 'promise', config, record);
  }
  wrap(fs, 'createWriteStream', 'createWriteStream', 'sync', config, record);
  wrap(fs, 'createReadStream', 'createReadStream', 'sync', config, record);
}
