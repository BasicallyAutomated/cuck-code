/**
 * A fake shell over a MemoryFs: a handful of commands, `&&` / `||` / `;` sequences and simple pipes, enough for a
 * mock agent and the conformance suite — `echo`, `cat`, `ls`, `pwd`, `cd`, `mkdir`, `touch`, `rm`, `true`, `false`,
 * `exit N`, `sleep N`, `yes`, `printenv`, `env`, `grep`, `head`, `wc -l`, `git status|diff|log`, the configured
 * test command (the rule-based runner) and `pnpm install`. Anything else: `command not found`, exit 127. A terminal
 * (MemoryPty) is the same shell behind a line editor.
 */
import { formatHunks } from '../lib/diff.ts';
import { decodeText } from '../lib/text.ts';
import { ToolFailure } from '../protocol/errors.ts';
import { joinRelative, normalizeRelative } from '../policy/paths.ts';
import type { HostProcesses, ProcessExit, ProcessSpec, PtyAdapter, PtyProcess, PtySpawnSpec } from '../host/types.ts';
import type { MemoryFs } from './fs.ts';
import type { MemoryGit } from './git.ts';
import type { MemoryTestAdapter } from './tests.ts';

type Operator = '&&' | '||' | ';' | '|';

interface Segment {
  readonly words: readonly string[];
  /** How it joins the NEXT segment. */
  readonly op: Operator | null;
}

/** Words with quotes and backslashes resolved, split at control operators. */
export function splitCommandLine(line: string): Segment[] {
  const out: Segment[] = [];
  let words: string[] = [];
  let word = '';
  let inWord = false;
  let quote: string | null = null;
  const endWord = () => {
    if (inWord) words.push(word);
    word = '';
    inWord = false;
  };
  const endSegment = (op: Operator | null) => {
    endWord();
    if (words.length > 0 || op !== null) out.push({ words, op });
    words = [];
  };
  for (let i = 0; i < line.length; i += 1) {
    const char = line.charAt(i);
    if (quote !== null) {
      if (char === quote) quote = null;
      else word += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      inWord = true;
    } else if (char === '\\' && i + 1 < line.length) {
      i += 1;
      word += line.charAt(i);
      inWord = true;
    } else if (line.startsWith('&&', i) || line.startsWith('||', i)) {
      endSegment(line.startsWith('&&', i) ? '&&' : '||');
      i += 1;
    } else if (char === ';' || char === '\n') endSegment(';');
    else if (char === '|') endSegment('|');
    else if (char === ' ' || char === '\t' || char === '\r') endWord();
    else {
      word += char;
      inWord = true;
    }
  }
  endSegment(null);
  return out.filter((segment) => segment.words.length > 0);
}

const TEXT = new TextDecoder();

type Sink = 'stdout' | 'stderr' | 'null' | 'file';

/** `2>&1`, `1>&2`, `>&2`, `>/dev/null`, `2>/dev/null`, `> file`, `>> file`: taken out of the words. */
function redirections(input: readonly string[]): {
  readonly words: readonly string[];
  readonly stdoutTo: Sink;
  readonly stderrTo: Sink;
  readonly file: { readonly path: string; readonly append: boolean } | null;
} {
  const words: string[] = [];
  let stdoutTo: Sink = 'stdout';
  let stderrTo: Sink = 'stderr';
  let file: { path: string; append: boolean } | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const word = input[i] ?? '';
    if (word === '2>&1') stderrTo = stdoutTo;
    else if (word === '1>&2' || word === '>&2') stdoutTo = 'stderr';
    else if (word === '>/dev/null' || word === '1>/dev/null') stdoutTo = 'null';
    else if (word === '2>/dev/null') stderrTo = 'null';
    else if (/^1?>>?$/.test(word) && i + 1 < input.length) {
      file = { path: input[i + 1] ?? '', append: word.endsWith('>>') };
      stdoutTo = 'file';
      i += 1;
    } else if (/^1?>>?[^>&]/.test(word)) {
      file = { path: word.replace(/^1?>>?/, ''), append: /^1?>>/.test(word) };
      stdoutTo = 'file';
    } else words.push(word);
  }
  return { words, stdoutTo, stderrTo, file };
}

function sleep(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

interface Io {
  readonly stdin: string;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

export interface MemoryShellOptions {
  readonly fs: MemoryFs;
  readonly git?: MemoryGit;
  readonly tests?: MemoryTestAdapter;
}

export class MemoryShell implements HostProcesses {
  readonly #fs: MemoryFs;
  readonly #git: MemoryGit | undefined;
  readonly #tests: MemoryTestAdapter | undefined;

  constructor(options: MemoryShellOptions) {
    this.#fs = options.fs;
    this.#git = options.git;
    this.#tests = options.tests;
  }

  quote(argument: string): string {
    return `'${argument.replace(/'/g, `'\\''`)}'`;
  }

  async run(spec: ProcessSpec): Promise<ProcessExit> {
    let cwd = spec.cwd;
    let status = 0;
    let previous: Operator | null = null;
    let piped: string | null = null;
    const segments = splitCommandLine(spec.command);
    for (const segment of segments) {
      if (spec.signal.aborted) return { exitCode: null, signal: 'SIGTERM' };
      const skip = (previous === '&&' && status !== 0) || (previous === '||' && status === 0);
      previous = segment.op;
      if (skip) continue;
      const { words, stdoutTo, stderrTo, file } = redirections(segment.words);
      const [name = '', ...args] = words;
      let captured = '';
      let written = '';
      const toStdout = (text: string) => {
        if (segment.op === '|') captured += text;
        else spec.onOutput('stdout', text);
      };
      const route = (target: 'stdout' | 'stderr' | 'null' | 'file', text: string) => {
        if (target === 'stdout') toStdout(text);
        else if (target === 'stderr') spec.onOutput('stderr', text);
        else if (target === 'file') written += text;
      };
      const io: Io = {
        stdin: piped ?? spec.stdin ?? '',
        out: (text) => {
          route(stdoutTo, text);
        },
        err: (text) => {
          route(stderrTo, text);
        },
      };
      if (name === 'cd') {
        const target = this.#resolve(cwd, args[0] ?? '.');
        const stat = target === null ? null : await this.#fs.stat(target).catch(() => null);
        if (target === null || stat?.kind !== 'dir') {
          io.err(`cd: ${args[0] ?? ''}: No such file or directory\n`);
          status = 1;
        } else {
          cwd = target;
          status = 0;
        }
        piped = null;
        continue;
      }
      const result = await this.#command(name, args, cwd, spec, io);
      if (result === null) return { exitCode: null, signal: 'SIGTERM' };
      status = result;
      if (file) {
        const path = this.#resolve(cwd, file.path);
        try {
          if (path === null) throw new ToolFailure('outside_root', 'outside');
          const before = file.append ? ((await this.#read(cwd, file.path)) ?? '') : '';
          await this.#fs.writeFile(path, new TextEncoder().encode(before + written), { createDirs: false });
        } catch {
          io.err(`sh: ${file.path}: cannot create\n`);
          status = 1;
        }
      }
      piped = segment.op === '|' ? captured : null;
      if (name === 'exit') return { exitCode: status, signal: null };
    }
    return { exitCode: status, signal: null };
  }

  /** A path argument → root-relative, or null when it leaves the root. */
  #resolve(cwd: string, arg: string): string | null {
    try {
      if (arg.startsWith('/')) return normalizeRelative(arg, { rootAbsolute: this.#fs.root });
      return normalizeRelative(joinRelative(cwd, arg));
    } catch {
      return null;
    }
  }

  async #read(cwd: string, arg: string): Promise<string | null> {
    const path = this.#resolve(cwd, arg);
    if (path === null) return null;
    try {
      const decoded = decodeText(await this.#fs.readFile(path));
      return decoded.binary ? '' : decoded.text;
    } catch {
      return null;
    }
  }

  /** Exit status, or null when aborted. */
  async #command(
    name: string,
    args: readonly string[],
    cwd: string,
    spec: ProcessSpec,
    io: Io,
  ): Promise<number | null> {
    switch (name) {
      case 'true':
      case ':':
        return 0;
      case 'false':
        return 1;
      case 'exit':
        return Number.parseInt(args[0] ?? '0', 10) || 0;
      case 'echo': {
        const newline = args[0] !== '-n';
        io.out((newline ? args : args.slice(1)).join(' ') + (newline ? '\n' : ''));
        return 0;
      }
      case 'pwd':
        io.out(`${cwd === '.' ? this.#fs.root : `${this.#fs.root}/${cwd}`}\n`);
        return 0;
      case 'cat': {
        if (args.length === 0) {
          io.out(io.stdin);
          return 0;
        }
        let status = 0;
        for (const arg of args) {
          const text = await this.#read(cwd, arg);
          if (text === null) {
            io.err(`cat: ${arg}: No such file or directory\n`);
            status = 1;
          } else io.out(text);
        }
        return status;
      }
      case 'ls': {
        const all = args.some((arg) => /^-[a-zA-Z]*a/.test(arg));
        const targets = args.filter((arg) => !arg.startsWith('-'));
        let status = 0;
        for (const target of targets.length > 0 ? targets : ['.']) {
          const path = this.#resolve(cwd, target);
          try {
            if (path === null) throw new ToolFailure('outside_root', 'outside');
            const entries = await this.#fs.readDir(path);
            const names = entries
              .map((entry) => entry.name)
              .filter((entry) => all || !entry.startsWith('.'))
              .sort();
            io.out(names.length > 0 ? `${names.join('\n')}\n` : '');
          } catch {
            io.err(`ls: cannot access '${target}': No such file or directory\n`);
            status = 2;
          }
        }
        return status;
      }
      case 'mkdir':
      case 'touch':
      case 'rm': {
        let status = 0;
        for (const arg of args.filter((value) => !value.startsWith('-'))) {
          const path = this.#resolve(cwd, arg);
          try {
            if (path === null || path === '.') throw new ToolFailure('outside_root', 'outside');
            if (name === 'mkdir') await this.#fs.mkdir(path);
            else if (name === 'touch') {
              if (!(await this.#fs.lstat(path)))
                await this.#fs.writeFile(path, new Uint8Array(), { createDirs: false });
            } else await this.#fs.remove(path, { recursive: args.some((value) => /^-[a-zA-Z]*r/i.test(value)) });
          } catch {
            io.err(`${name}: ${arg}: cannot do that\n`);
            status = 1;
          }
        }
        return status;
      }
      case 'sleep': {
        const seconds = Number(args[0] ?? '0');
        return (await sleep(Math.max(0, seconds) * 1000, spec.signal)) ? 0 : null;
      }
      case 'yes': {
        const line = `${args.length > 0 ? args.join(' ') : 'y'}\n`;
        const chunk = line.repeat(Math.max(1, Math.floor(4096 / line.length)));
        for (;;) {
          io.out(chunk);
          if (!(await sleep(0, spec.signal))) return null;
        }
      }
      case 'printenv': {
        if (args.length === 0) {
          io.out(
            Object.entries(spec.env)
              .map(([key, value]) => `${key}=${value}\n`)
              .join(''),
          );
          return 0;
        }
        const value = spec.env[args[0] ?? ''];
        if (value === undefined) return 1;
        io.out(`${value}\n`);
        return 0;
      }
      case 'env':
        io.out(
          Object.entries(spec.env)
            .map(([key, value]) => `${key}=${value}\n`)
            .join(''),
        );
        return 0;
      case 'grep': {
        const pattern = args.find((arg) => !arg.startsWith('-'));
        if (pattern === undefined) return 2;
        const files = args.filter((arg) => !arg.startsWith('-') && arg !== pattern);
        const sources = files.length === 0 ? [io.stdin] : await Promise.all(files.map((file) => this.#read(cwd, file)));
        const lines = sources.flatMap((text) => (text ?? '').split('\n')).filter((line) => line.includes(pattern));
        io.out(lines.length > 0 ? `${lines.join('\n')}\n` : '');
        return lines.length > 0 ? 0 : 1;
      }
      case 'head': {
        const count = Number(args.find((arg) => /^\d+$/.test(arg)) ?? '10');
        io.out(`${io.stdin.split('\n').slice(0, count).join('\n')}\n`);
        return 0;
      }
      case 'wc':
        io.out(`${String(io.stdin.split('\n').length - (io.stdin.endsWith('\n') ? 1 : 0))}\n`);
        return 0;
      case 'git':
        return this.#gitCommand(args, io);
      default: {
        const test = this.#tests?.match([name, ...args]);
        if (test) {
          const result = this.#tests?.execute(test.filter);
          io.out(result?.output ?? '');
          return result?.exitCode ?? 1;
        }
        if ((name === 'pnpm' || name === 'npm') && args[0] === 'install') {
          io.out('Lockfile is up to date, resolution step is skipped\nAlready up to date\n');
          return 0;
        }
        io.err(`sh: ${name}: command not found\n`);
        return 127;
      }
    }
  }

  async #gitCommand(args: readonly string[], io: Io): Promise<number> {
    const git = this.#git;
    if (!git) {
      io.err('fatal: not a git repository (or any of the parent directories): .git\n');
      return 128;
    }
    switch (args[0]) {
      case 'status': {
        const status = await git.status();
        const lines = [`On branch ${status.branch ?? '(detached)'}`];
        if (status.clean) lines.push('nothing to commit, working tree clean');
        for (const file of status.files) {
          lines.push(
            file.worktree === 'untracked'
              ? `?? ${file.path}`
              : `${file.index === 'unmodified' ? ' ' : file.index.charAt(0).toUpperCase()}${file.worktree === 'unmodified' ? ' ' : file.worktree.charAt(0).toUpperCase()} ${file.path}`,
          );
        }
        io.out(`${lines.join('\n')}\n`);
        return 0;
      }
      case 'diff': {
        const diff = await git.diff({}, 3);
        io.out(
          diff.files
            .map((file) => `diff --git a/${file.path} b/${file.path}\n${formatHunks(file.hunks, file.path)}`)
            .join(''),
        );
        return 0;
      }
      case 'log': {
        const log = await git.log({}, 20);
        io.out(log.commits.map((commit) => `${commit.shortSha} ${commit.subject}\n`).join(''));
        return 0;
      }
      default:
        io.err(`git: '${args[0] ?? ''}' is not available in this shell\n`);
        return 1;
    }
  }
}

/** A terminal over the fake shell: echo, a line editor (Enter, Backspace, Ctrl-C) and a `$ ` prompt. */
export class MemoryPtyAdapter implements PtyAdapter {
  readonly #shell: MemoryShell;

  constructor(shell: MemoryShell) {
    this.#shell = shell;
  }

  spawn(spec: PtySpawnSpec): PtyProcess {
    const shell = this.#shell;
    const dataListeners: ((data: string) => void)[] = [];
    const exitListeners: ((code: number | null) => void)[] = [];
    let line = '';
    let busy: AbortController | null = null;
    let exited = false;
    const write = (text: string) => {
      const out = text.replace(/\r?\n/g, '\r\n');
      queueMicrotask(() => {
        for (const listener of dataListeners) listener(out);
      });
    };
    const exit = (code: number | null) => {
      if (exited) return;
      exited = true;
      busy?.abort();
      queueMicrotask(() => {
        for (const listener of exitListeners) listener(code);
      });
    };
    const prompt = () => {
      write('$ ');
    };
    const runLine = (command: string) => {
      if (command.trim() === 'exit') {
        exit(0);
        return;
      }
      const controller = new AbortController();
      busy = controller;
      void shell
        .run({
          command,
          cwd: spec.cwd,
          env: spec.env,
          signal: controller.signal,
          onOutput: (_stream, chunk) => {
            write(typeof chunk === 'string' ? chunk : TEXT.decode(chunk));
          },
        })
        .finally(() => {
          busy = null;
          if (!exited) prompt();
        });
    };
    prompt();
    return {
      shell: spec.shell ?? 'sh',
      onData: (listener) => {
        dataListeners.push(listener);
      },
      onExit: (listener) => {
        exitListeners.push(listener);
      },
      write: (data) => {
        for (const char of data) {
          if (char === '\u0003') {
            busy?.abort();
            line = '';
            write('^C\n');
            if (!busy) prompt();
          } else if (busy) continue;
          else if (char === '\r' || char === '\n') {
            write('\n');
            const command = line;
            line = '';
            if (command.trim() === '') prompt();
            else runLine(command);
          } else if (char === '\u007f' || char === '\b') {
            if (line.length > 0) {
              line = line.slice(0, -1);
              write('\b \b');
            }
          } else {
            line += char;
            write(char);
          }
        }
      },
      resize: () => {
        // A fake terminal has no layout to update.
      },
      kill: () => {
        exit(0);
      },
    };
  }
}
