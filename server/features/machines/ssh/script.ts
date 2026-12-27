/**
 * What an SSH machine's shell runs for one command (docs/architecture/ssh-machines.md § Commands). Pure: it builds
 * text and reads text. The engine opens ONE exec channel per command, and its command line is always the same fixed
 * script (`RUN`): nothing the agent or a person wrote is on the remote argv of the wrapper, so nothing shows in `ps`
 * but the command itself (as it would locally).
 *
 *  - The command, its folder and its environment arrive on the channel's stdin as a header of `sh` assignments, each
 *    value written as octal escapes for `printf` (so no value is ever parsed by the shell), ended by `END`. The secret
 *    carriers (`CC_SV_<n>`, project-secrets/worker-boundary.ts) ride there too, never on a command line.
 *  - The login environment sshd gave the channel is cut to the base names a program needs (PATH, HOME, the locale…);
 *    every other inherited variable, `SSH_CONNECTION` and `SSH_AUTH_SOCK` included, is unset before the command runs.
 *  - `setsid` (else `set -m`) puts the command in a process group of its own; its first line on stderr is `PGID <n>`
 *    (written by the job itself before it becomes the command, so it is always first), which the engine strips and
 *    keeps. A cancel, a timeout or the kill switch sends `kill -TERM` and then `kill -KILL` to that group over a
 *    second channel (`killScript`), so the whole remote tree dies, and the wrapper kills what is left of the group
 *    when the command exits (a background child that kept its output open).
 *  - The command's own stdin follows the header on the same stream.
 */

/** The line that ends the header. */
export const HEADER_END = '__CC_END__';
/** The marker the job writes on stderr before it runs the command: `__CC_PGID__ <pgid>\n`. */
export const PGID_MARKER = '__CC_PGID__ ';
/** What the wrapper exits with when the folder is not there (not an exit code a command is likely to give). */
export const NO_FOLDER_EXIT = 97;

/** The names kept from the login environment sshd made (the rest are unset). */
const KEEP = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LANGUAGE', 'TZ', 'TMPDIR', 'LC_ALL'];
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The wrapper, run as `/bin/sh -c RUN` by the account's login shell. Its own variables are `__cc_*`. */
export const RUN = [
  `__cc_keep=' ${KEEP.join(' ')} '`,
  "for __cc_n in $(env | sed -n 's/^\\([A-Za-z_][A-Za-z0-9_]*\\)=.*/\\1/p'); do",
  '  case "$__cc_n" in LC_*) continue ;; esac',
  '  case "$__cc_keep" in *" $__cc_n "*) ;; *) unset "$__cc_n" 2>/dev/null ;; esac',
  'done',
  `while IFS= read -r __cc_l; do [ "$__cc_l" = '${HEADER_END}' ] && break; eval "$__cc_l"; done`,
  'unset __cc_v __cc_n __cc_keep __cc_l',
  `cd -- "$__cc_cwd" 2>/dev/null || { echo 'cc-ssh: the folder is not there' >&2; exit ${String(NO_FOLDER_EXIT)}; }`,
  // A group of its own: `setsid` where there is one (dash, Debian's and Ubuntu's /bin/sh, turns `set -m` off with no
  // tty and leaves the job in the wrapper's group), else job control (`set -m`, macOS and the BSDs).
  // Its stdin is the channel's, by an explicit redirection: a shell without job control gives a background job
  // /dev/null as its stdin before any redirection of its own.
  'if command -v setsid >/dev/null 2>&1; then __cc_g=setsid; else __cc_g=; set -m 2>/dev/null; fi',
  'exec 3<&0',
  `$__cc_g /bin/sh -c 'printf "${PGID_MARKER}%s\\n" "$$" >&2; exec /bin/sh -c "$1"' cc-job "$__cc_cmd" <&3 3<&- &`,
  'exec 3<&-',
  '__cc_p=$!',
  'unset __cc_cmd __cc_cwd __cc_g',
  'wait "$__cc_p"; __cc_s=$?',
  // No `--`: dash's kill refuses it ("Illegal number: -"), and a negative pid after the signal is read as a group.
  'kill -KILL "-$__cc_p" 2>/dev/null',
  'exit "$__cc_s"',
].join('\n');

/** `text` as `printf %b` escapes (`\0NNN` a byte): digits and backslashes only, so no shell reads into it. */
function octal(text: string): string {
  let out = '';
  for (const byte of Buffer.from(text, 'utf8')) out += `\\0${byte.toString(8).padStart(3, '0')}`;
  return out;
}

/**
 * The exec channel's command line: the fixed wrapper under the POSIX shell, whatever the login shell is. ONE line,
 * with the wrapper as escapes the POSIX shell decodes and evaluates (2026-11-28: the router's csh refuses a quoted
 * string across lines, "Unmatched '", so every command on it failed). It stays a fixed text: nothing the agent or a
 * person wrote is in it.
 */
export const RUN_COMMAND = `exec /bin/sh -c 'eval "$(printf %b "${octal(RUN)}")"'`;

/** A value as `printf` octal escapes, plus a guard `x` so command substitution keeps its trailing newlines. */
function escaped(value: string): string {
  let out = '';
  for (const byte of Buffer.from(value, 'utf8')) out += `\\${byte.toString(8).padStart(3, '0')}`;
  return `${out}x`;
}

function assignment(name: string, value: string, exported: boolean): string {
  const set = `__cc_v=$(printf '${escaped(value)}'); ${exported ? 'export ' : ''}${name}="\${__cc_v%x}"`;
  return set;
}

/**
 * The header for one command: its environment (names a shell can hold; ours, `__cc_*`, refused), its folder and the
 * command line. Values are never parsed: each is escapes for `printf`.
 */
export function header(input: {
  readonly command: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}): string {
  const lines: string[] = [];
  for (const [name, value] of Object.entries(input.env)) {
    if (!NAME.test(name) || name.startsWith('__cc_') || value.includes('\0')) continue;
    lines.push(assignment(name, value, true));
  }
  lines.push(assignment('__cc_cwd', input.cwd, false));
  lines.push(assignment('__cc_cmd', input.command, false));
  lines.push(HEADER_END);
  return `${lines.join('\n')}\n`;
}

/** Kills a command's process group: `TERM` first, `KILL` after the grace. Null when `pgid` is not a group id. */
export function killScript(pgid: number, signal: 'TERM' | 'KILL'): string | null {
  if (!Number.isInteger(pgid) || pgid <= 1) return null;
  // No `--`: the account's login shell may be dash, whose kill refuses it.
  return `kill -${signal} -${String(pgid)} 2>/dev/null; true`;
}

/**
 * Splits the PGID line off the start of stderr. Feed the bytes in order; `push` answers the stderr bytes to pass on
 * (the marker line removed) and `pgid` holds the group once its line was seen. Bytes after the line are passed on as
 * they came (a multi-byte character is never cut here).
 */
export class PgidReader {
  #buffer: Buffer = Buffer.alloc(0);
  #done = false;
  pgid: number | null = null;

  push(chunk: Uint8Array): Uint8Array {
    if (this.#done) return chunk;
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    const newline = this.#buffer.indexOf(0x0a);
    if (newline < 0) {
      // Not the marker after all (the wrapper's own error before the job started): pass it on at once.
      const head = this.#buffer.subarray(0, PGID_MARKER.length).toString('latin1');
      if (!PGID_MARKER.startsWith(head)) return this.#flush();
      return new Uint8Array(0);
    }
    const line = this.#buffer.subarray(0, newline).toString('latin1');
    if (!line.startsWith(PGID_MARKER)) return this.#flush();
    const rest = this.#buffer.subarray(newline + 1);
    this.#done = true;
    this.#buffer = Buffer.alloc(0);
    const value = Number(line.slice(PGID_MARKER.length));
    this.pgid = Number.isInteger(value) && value > 1 ? value : null;
    return new Uint8Array(rest);
  }

  /** What is held back, when the stream ends. */
  end(): Uint8Array {
    return this.#flush();
  }

  #flush(): Uint8Array {
    this.#done = true;
    const out = this.#buffer;
    this.#buffer = Buffer.alloc(0);
    return new Uint8Array(out);
  }
}
