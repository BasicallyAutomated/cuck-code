/**
 * One side of a `copy_files` on a machine (packages/agent-runtime/src/tools/machines/copy.ts › FileHost), over the
 * tool-host calls its lease carries: `fs.read` (base64, by byte range) reads, `cmd.run` with fixed POSIX scripts
 * lists, hashes and writes. Every path is relative to the lease's root (the host confines it) and reaches the script
 * in its environment, never spliced into the command line; the bytes written ride `stdin` as base64.
 *
 * `shellFileHost` is the same over a command road with no stdin (an AutoHUB agent without the tool-host worker: one
 * command per call over its SSH): reads come back as base64 output and writes ride the command line, in smaller
 * chunks (SHELL_CHUNK reads, SHELL_APPEND writes), with the paths as quoted words; a folder's files go together
 * (./bulk.ts).
 *
 * The scripts need a POSIX shell with `find`, `wc`, `head`, `tail`, `base64` and `sha256sum` (or `shasum`, or
 * `openssl`): Linux and macOS. A Windows machine is refused by name.
 */
import type { FileEntry, FileHost, Listing } from '../../../../packages/agent-runtime/src/tools/machines/copy.ts';

/** One `cmd.run`'s answer as the scripts read it. */
export interface ScriptRun {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly truncated: boolean;
}

/** A tool-host call on a lease (./tool-port.ts adapts LeasedHost.call to this). */
export type FileHostCall = (
  tool: 'cmd.run' | 'fs.read',
  input: Readonly<Record<string, unknown>>,
  signal: AbortSignal,
) => Promise<
  | { readonly ok: true; readonly output: unknown }
  | { readonly ok: false; readonly message: string; readonly code?: string }
>;

/** 512 KiB a chunk on the tool road (fs.read's 1 MiB cap; ~700 KB of base64 on stdin). */
export const TOOL_CHUNK = 512 * 1024;
/** 24 KiB a chunk on a command-only road (a read: its base64 comes back as output, under the hub’s 64 KiB). */
export const SHELL_CHUNK = 24 * 1024;
/** 4 KiB an append there: its base64 rides the command line, which AutoHUB caps (APP_LINK_MAX_SSH_COMMAND, 8000). */
export const SHELL_APPEND = 4 * 1024;
const SCRIPT_TIMEOUT_MS = 120_000;

/** sha256 of stdin, whichever tool the machine has; prints the hex first. */
export const HASH = `h() { if command -v sha256sum >/dev/null 2>&1; then sha256sum; elif command -v shasum >/dev/null 2>&1; then shasum -a 256; else openssl dgst -sha256 -r; fi; }`;
export const DECODE = `dec() { if printf 'YQ==' | base64 -d >/dev/null 2>&1; then base64 -d; else base64 -D; fi; }`;

/** Lists `$CC_P`: `F` and one `size\texec\t` line for a file, `D` and `size\texec\tpath` lines for a folder, `N`. */
export const LIST_SCRIPT = [
  'p=$CC_P',
  `if [ -f "$p" ]; then x=0; [ -x "$p" ] && x=1; printf 'F\\n%s\\t%s\\t\\n' "$(wc -c < "$p" | tr -d ' ')" "$x"; exit 0; fi`,
  `[ -d "$p" ] || { printf 'N\\n'; exit 0; }`,
  'cd "$p" || exit 3',
  `printf 'D\\n'`,
  'set --',
  `nl='\n'`,
  'old=$IFS; IFS=$nl',
  'for n in $CC_X; do if [ $# -gt 0 ]; then set -- "$@" -o; fi; set -- "$@" -name "$n"; done',
  'IFS=$old',
  `if [ $# -gt 0 ]; then set -- \\( "$@" \\) -prune -o; fi`,
  `find . "$@" -type f -exec sh -c 'for f do x=0; [ -x "$f" ] && x=1; printf "%s\\t%s\\t%s\\n" "$(wc -c < "$f" | tr -d " ")" "$x" "\${f#./}"; done' sh {} +`,
].join('\n');

/** `$CC_P`'s size, or `missing`. */
export const SIZE_SCRIPT = `if [ -f "$CC_P" ]; then wc -c < "$CC_P" | tr -d ' '; else echo missing; fi`;
/** `$CC_P`'s SHA-256 (of its first `$CC_N` bytes when set), or `missing`. */
export const SHA_SCRIPT = [
  HASH,
  `[ -f "$CC_P" ] || { echo missing; exit 0; }`,
  `if [ -n "$CC_N" ]; then head -c "$CC_N" "$CC_P" | h; else h < "$CC_P"; fi`,
].join('\n');
/** Appends stdin (base64) to `$CC_P`, its folder made. */
export const APPEND_SCRIPT = [DECODE, 'mkdir -p "$(dirname "$CC_P")" && dec >> "$CC_P"'].join('\n');
export const TRUNCATE_SCRIPT = `mkdir -p "$(dirname "$CC_P")" && : > "$CC_P"`;
export const COMMIT_SCRIPT = `mkdir -p "$(dirname "$CC_T")" && mv -f "$CC_F" "$CC_T" && { [ "$CC_X" != 1 ] || chmod +x "$CC_T"; }`;
export const REMOVE_SCRIPT = `rm -f "$CC_P"`;
/** `$CC_L` bytes of `$CC_P` from byte `$CC_O`, as base64 (the read on a road with no `fs.read`). */
export const READ_SCRIPT = `tail -c +"$(($CC_O + 1))" "$CC_P" | head -c "$CC_L" | base64 | tr -d '\\n'`;

const HEX = /^([0-9a-f]{64})\b/;

/** A listing script's output, read back (lines that do not parse are files with tabs or newlines: refused). */
export function parseListing(stdout: string): Listing | null {
  const lines = stdout.split('\n');
  const head = lines[0]?.trim();
  if (head === 'N') return null;
  if (head !== 'F' && head !== 'D') throw new Error(`the listing did not answer (${stdout.slice(0, 200)})`);
  const files: FileEntry[] = [];
  for (const line of lines.slice(1)) {
    if (line === '') continue;
    const [size, exec, ...rest] = line.split('\t');
    const path = rest.join('\t');
    if (size === undefined || !/^\d+$/.test(size) || (head === 'D' && path === ''))
      throw new Error(`a file name the copy cannot carry: ${line.slice(0, 200)}`);
    files.push({ path: head === 'F' ? '' : path, size: Number(size), executable: exec === '1' });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { kind: head === 'F' ? 'file' : 'dir', files };
}

export const quote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

/** A road that runs one script: env and stdin where it has them (the tool road), else in the command line. */
interface ScriptRoad {
  run(script: string, env: Readonly<Record<string, string>>, signal: AbortSignal, stdin?: string): Promise<ScriptRun>;
}

function fileHostOver(
  road: ScriptRoad,
  options: {
    readonly label: string;
    readonly chunkBytes: number;
    /** The most bytes one append command carries (a chunk is then several). */
    readonly appendBytes?: number;
    readonly read?: (path: string, offset: number, length: number, signal: AbortSignal) => Promise<Uint8Array | null>;
    readonly close: () => Promise<void>;
  },
): FileHost {
  const must = async (
    script: string,
    env: Readonly<Record<string, string>>,
    signal: AbortSignal,
    stdin?: string,
  ): Promise<string> => {
    const result = await road.run(script, env, signal, stdin);
    if (result.exitCode !== 0)
      throw new Error(
        `${options.label}: ${(result.stderr.trim() || result.stdout.trim() || `exit ${String(result.exitCode)}`).slice(0, 400)}`,
      );
    return result.stdout;
  };
  const shellRead = async (path: string, offset: number, length: number, signal: AbortSignal): Promise<Uint8Array> => {
    const out = await must(READ_SCRIPT, { CC_P: path, CC_O: String(offset), CC_L: String(length) }, signal);
    return Buffer.from(out.trim(), 'base64');
  };
  return {
    label: options.label,
    chunkBytes: options.chunkBytes,
    async list(path, excludes, signal) {
      const result = await road.run(LIST_SCRIPT, { CC_P: path, CC_X: excludes.join('\n') }, signal);
      if (result.truncated)
        throw new Error(`${options.label}: too many files to list in one copy; copy its folders one by one`);
      if (result.exitCode !== 0)
        throw new Error(
          `${options.label}: ${(result.stderr.trim() || result.stdout.trim() || `exit ${String(result.exitCode)}`).slice(0, 400)}`,
        );
      return parseListing(result.stdout);
    },
    async size(path, signal) {
      const out = (await must(SIZE_SCRIPT, { CC_P: path }, signal)).trim();
      return out === 'missing' ? null : Number(out);
    },
    async sha256(path, signal, bytes) {
      const out = (
        await must(SHA_SCRIPT, { CC_P: path, CC_N: bytes === undefined ? '' : String(bytes) }, signal)
      ).trim();
      if (out === 'missing') return null;
      const hex = HEX.exec(out)?.[1];
      if (hex === undefined) throw new Error(`${options.label}: no SHA-256 tool answered (${out.slice(0, 120)})`);
      return hex;
    },
    async read(path, offset, length, signal) {
      const fast = await options.read?.(path, offset, length, signal);
      return fast ?? shellRead(path, offset, length, signal);
    },
    async append(path, bytes, signal) {
      const step = options.appendBytes ?? Math.max(1, bytes.length);
      for (let at = 0; at < bytes.length || at === 0; at += step) {
        const part = bytes.subarray(at, at + step);
        await must(APPEND_SCRIPT, { CC_P: path }, signal, Buffer.from(part).toString('base64'));
      }
    },
    async truncate(path, signal) {
      await must(TRUNCATE_SCRIPT, { CC_P: path }, signal);
    },
    async commit(from, to, executable, signal) {
      await must(COMMIT_SCRIPT, { CC_F: from, CC_T: to, CC_X: executable ? '1' : '0' }, signal);
    },
    async remove(path, signal) {
      await must(REMOVE_SCRIPT, { CC_P: path }, signal);
    },
    close: options.close,
  };
}

/** Over a lease's tool host (`cmd.run` with env and stdin; `fs.read` by byte range). */
export function toolFileHost(
  call: FileHostCall,
  options: { readonly label: string; readonly platform: string; readonly close: () => Promise<void> },
): FileHost {
  if (options.platform === 'win32')
    throw new Error(
      `${options.label} runs Windows: copy_files writes only to machines with a POSIX shell (Linux, macOS) yet.`,
    );
  const road: ScriptRoad = {
    async run(script, env, signal, stdin) {
      const answer = await call(
        'cmd.run',
        { command: script, env, timeoutMs: SCRIPT_TIMEOUT_MS, ...(stdin === undefined ? {} : { stdin }) },
        signal,
      );
      if (!answer.ok) throw new Error(`${options.label}: ${answer.message}`);
      const output = answer.output as { exitCode: number | null; stdout: string; stderr: string; truncated: boolean };
      return output;
    },
  };
  return fileHostOver(road, {
    label: options.label,
    chunkBytes: TOOL_CHUNK,
    // fs.read by byte range; a path the host protects (.env, keys) falls back to the shell read.
    async read(path, offset, length, signal) {
      const answer = await call(
        'fs.read',
        { path, encoding: 'base64', byteOffset: offset, byteLength: length },
        signal,
      );
      if (answer.ok) return Buffer.from((answer.output as { content: string }).content, 'base64');
      if (answer.code === 'protected_path' || answer.code === 'permission_denied') return null;
      throw new Error(`${options.label}: ${answer.message}`);
    },
    close: options.close,
  });
}

/** The scripts that write: their root is made when it does not exist yet (a copy into a new folder). */
const WRITE_SCRIPTS: ReadonlySet<string> = new Set([APPEND_SCRIPT, TRUNCATE_SCRIPT, COMMIT_SCRIPT]);

/**
 * Into the root of a command-only road (2026-11-28: a copy into a folder not yet made answered a bare "exit 3"). A
 * write makes it; a listing or a size or hash of a root that does not exist is answered as nothing there (the copy's
 * destination before its first file); anything else says which folder is missing.
 */
export function enterRoot(script: string, root: string): string {
  const folder = quote(root);
  if (WRITE_SCRIPTS.has(script)) return `mkdir -p ${folder} && cd ${folder} || exit 3`;
  const missing =
    script === LIST_SCRIPT
      ? `printf 'N\\n'; exit 0`
      : script === SIZE_SCRIPT || script === SHA_SCRIPT
        ? 'echo missing; exit 0'
        : script === REMOVE_SCRIPT
          ? 'exit 0'
          : `printf '%s\\n' ${quote(`the folder ${root} does not exist there`)}; exit 3`;
  return `cd ${folder} || { ${missing}; }`;
}

/** Over a command-only road (one command a call, no stdin, no env): an AutoHUB agent's SSH. */
export function shellFileHost(
  run: (command: string, signal: AbortSignal) => Promise<ScriptRun>,
  options: { readonly label: string; readonly root: string; readonly close: () => Promise<void> },
): FileHost {
  const road: ScriptRoad = {
    run(script, env, signal, stdin) {
      const exports = Object.entries(env)
        .map(([name, value]) => `${name}=${quote(value)}; export ${name}`)
        .join('; ');
      const body = stdin === undefined ? script : `printf '%s' ${quote(stdin)} | {\n${script}\n}`;
      // Only stdout is read back (this road mixes stderr into it), so stderr is dropped; exit codes still say.
      return run(`exec 2>/dev/null\n${enterRoot(script, options.root)}\n${exports}\n${body}`, signal);
    },
  };
  return fileHostOver(road, {
    label: options.label,
    chunkBytes: SHELL_CHUNK,
    appendBytes: SHELL_APPEND,
    close: options.close,
  });
}
