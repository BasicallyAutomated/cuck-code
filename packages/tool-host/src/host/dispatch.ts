/**
 * createToolHost — the protocol over a backend (./types.ts). For every call, in this order:
 *
 *  1. validate the input (../protocol/validate.ts): `invalid_input` / `unknown_tool`;
 *  2. normalize and confine every path (`outside_root`), refuse protected ones (`protected_path`), check the
 *     tool is available here (`unsupported`);
 *  3. the permission gate (mode, deny list, allow list, session rules; may ask the controller): `command_denied`,
 *     `permission_denied`;
 *  4. run it under its timeout and the caller's cancel signal, within the size limits;
 *  5. write one audit entry; answer exactly one result.
 *
 * Results never throw: every failure is `{ ok: false, error }` with a code from the closed set.
 */
import { applyHunks, diffHunks, parseHunks } from '../lib/diff.ts';
import { globDepthOf, globToRegExp, literalDirOf, pathGlobMatcher } from '../lib/glob.ts';
import { etagOf } from '../lib/sha256.ts';
import {
  byteLength,
  decodeText,
  encodeText,
  lineEndingToKeep,
  splitLines,
  StreamDecoder,
  toBase64,
  type DecodedText,
} from '../lib/text.ts';
import { MemoryAuditLog, type AuditDecision, type AuditSink } from '../policy/audit.ts';
import { EnvPolicy } from '../policy/env.ts';
import { PermissionGate, type CallSummary, type GateOptions } from '../policy/gate.ts';
import { normalizeRelative, parentOf, ProtectedPaths, type PathOptions } from '../policy/paths.ts';
import { redact } from '../policy/redact.ts';
import { summarize } from '../reports/common.ts';
import { ToolFailure, toolError, type ToolError, type ToolErrorCode } from '../protocol/errors.ts';
import { DEFAULT_LIMITS, type HostLimits } from '../protocol/limits.ts';
import type { HostHello } from '../protocol/messages.ts';
import { validateCall } from '../protocol/validate.ts';
import { formatVersion, TOOL_PROTOCOL_VERSION } from '../protocol/version.ts';
import {
  TOOL_CATEGORIES,
  TOOL_NAMES,
  TOOLS_ADDED_IN_1_2,
  type CallEvent,
  type Checkpoint,
  type CheckpointFile,
  type CmdRunOutput,
  type EnforcementReport,
  type FsEntry,
  type GrepMatch,
  type HostEvent,
  type Termination,
  type TestRunOutput,
  type TestRunStatus,
  type ToolCall,
  type ToolCallOf,
  type ToolName,
  type ToolOutput,
  type ToolResult,
} from '../protocol/tools.ts';
import type { CallContext, HostBackend, IncomingCall, PtyProcess, ToolHost } from './types.ts';
import { walk, walkStart } from './walk.ts';
import { BackgroundProcesses } from './background.ts';
import { sniffImage } from './image.ts';
import { noLanguageServer, ReportingSet } from '../lsp/dispatch.ts';

export interface ToolHostOptions {
  readonly name: string;
  readonly version: string;
  /** `linux` / `darwin` / `win32` / `memory`. */
  readonly platform: string;
  readonly backend: HostBackend;
  /** Absolute inputs inside this root are mapped to relative ones (others: `outside_root`). */
  readonly paths?: PathOptions;
  readonly limits?: Partial<HostLimits>;
  /** The gate's options, or a gate shared with something else. */
  readonly permissions?: GateOptions | PermissionGate;
  /** Globs the file tools refuse besides `.git/` (e.g. `.env*`). */
  readonly protectedPaths?: readonly string[];
  /** The host's environment (the scrubbing base) and the names passed through as they are. */
  readonly env?: {
    readonly host: Readonly<Record<string, string | undefined>>;
    readonly passthrough?: readonly string[];
  };
  /** Another sink besides the in-memory log (a JSONL file). */
  readonly audit?: AuditSink;
  readonly now?: () => number;
  readonly newId?: () => string;
  /** Etags (default: the dependency-free SHA-256); a native hash must give the same `sha256:<hex>`. */
  readonly etag?: (data: Uint8Array) => string;
  /** Protocol 1.2: how firmly this host caps a job (announced in `hello`; the backend's stats carry it too). */
  readonly enforcement?: EnforcementReport;
}

class Aborted extends Error {
  readonly reason: 'cancelled' | 'timeout' | 'output_limit';
  constructor(reason: 'cancelled' | 'timeout' | 'output_limit') {
    super(reason);
    this.reason = reason;
  }
}

/** Throws when aborted, with the reason the signal carries. */
function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return;
  const reason: unknown = signal.reason;
  throw reason instanceof Aborted ? reason : new Aborted('cancelled');
}

/** Rejects with Aborted as soon as `signal` aborts. */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted)
    return Promise.reject(signal.reason instanceof Aborted ? signal.reason : new Aborted('cancelled'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason instanceof Aborted ? signal.reason : new Aborted('cancelled'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

const ERRNO_CODES: Readonly<Record<string, ToolErrorCode>> = {
  ENOENT: 'not_found',
  EEXIST: 'already_exists',
  ENOTDIR: 'not_a_directory',
  EISDIR: 'is_a_directory',
  ELOOP: 'outside_root',
};

function errorOf(error: unknown): ToolError {
  if (error instanceof ToolFailure) return error.error;
  if (error instanceof Aborted) {
    return error.reason === 'timeout'
      ? toolError('timeout', 'the call took longer than its timeout')
      : toolError('cancelled', 'the call was cancelled');
  }
  const errno = (error as { code?: unknown } | null)?.code;
  if (typeof errno === 'string') {
    const code = ERRNO_CODES[errno] ?? 'io_error';
    return toolError(code, `file system error ${errno}`, { errno });
  }
  return toolError('internal', error instanceof Error ? error.message.slice(0, 300) : 'unexpected failure');
}

/** Valid branch and ref names (git check-ref-format, plus: never an option). */
export function isSafeRefName(name: string): boolean {
  return (
    !name.startsWith('-') &&
    !name.startsWith('/') &&
    !name.endsWith('/') &&
    !name.endsWith('.') &&
    !name.endsWith('.lock') &&
    !name.includes('..') &&
    !name.includes('//') &&
    !name.includes('@{') &&
    name !== '@' &&
    // eslint-disable-next-line no-control-regex -- control characters are exactly what git refuses in a ref name
    !/[\u0000- \u007f~^:?*[\\]/.test(name)
  );
}

function refOrFail(name: string | undefined, field: string): void {
  if (name !== undefined && !isSafeRefName(name)) {
    throw new ToolFailure('invalid_input', `${field}: not a valid ref name`, { path: `input.${field}` });
  }
}

interface Touched {
  readonly paths: Set<string>;
}

interface StoredCheckpoint {
  readonly checkpoint: Checkpoint;
  readonly contents: ReadonlyMap<string, Uint8Array | null>;
}

export function createToolHost(options: ToolHostOptions): ToolHost {
  const { backend } = options;
  const fs = backend.fs;
  const limits: HostLimits = { ...DEFAULT_LIMITS, ...options.limits };
  const gate =
    options.permissions instanceof PermissionGate ? options.permissions : new PermissionGate(options.permissions);
  const protectedPaths = new ProtectedPaths(options.protectedPaths);
  const envPolicy = new EnvPolicy({ passthrough: options.env?.passthrough ?? [] });
  const hostEnv = options.env?.host ?? {};
  const audit = new MemoryAuditLog();
  const now = options.now ?? Date.now;
  let counter = 0;
  const newId =
    options.newId ??
    (() => {
      counter += 1;
      return `${now().toString(36)}-${String(counter)}`;
    });
  const etag = options.etag ?? etagOf;
  const lifetime = new AbortController();
  const listeners = new Set<(event: HostEvent) => void>();
  const ptys = new Map<string, PtyProcess>();
  // Every path the host changes is also reported to the language servers (A5.4), so their next answer sees it.
  const touched: Touched = {
    paths: new ReportingSet((path) => {
      lsp.touched(path);
    }),
  };
  const checkpoints = new Map<string, StoredCheckpoint>();

  const lsp = (backend.lsp ?? { open: noLanguageServer }).open(envPolicy.build(hostEnv, undefined), {
    filePath: (path) => filePath(path),
    readText: async (path) => {
      const { bytes, decoded } = await readText(path);
      return { text: decoded.text, etag: etag(bytes) };
    },
  });
  const tools = TOOL_NAMES.filter((tool) => {
    // Protocol 1.2's process and image tools: announced when this backend can run them (processes; images always),
    // else a call answers `unsupported`.
    if (tool === 'proc.list') return backend.processList !== undefined;
    if (tool.startsWith('proc.')) return backend.processes !== undefined;
    if (tool === 'fs.readImage') return true;
    // Protocol 1.4's language-server tools (A5.4): announced only with a language server configured.
    if (tool.startsWith('lsp.')) return lsp.announced;
    if ((TOOLS_ADDED_IN_1_2 as readonly ToolName[]).includes(tool)) return false;
    if (tool === 'cmd.run') return backend.processes !== undefined;
    if (tool === 'test.run') return backend.processes !== undefined && backend.tests !== undefined;
    if (tool.startsWith('pty.')) return backend.pty !== undefined;
    if (tool.startsWith('git.')) return backend.git !== undefined;
    if (tool === 'sys.stats') return backend.stats !== undefined;
    return true;
  });

  const background =
    backend.processes === undefined
      ? undefined
      : new BackgroundProcesses({
          processes: backend.processes.longLived ?? backend.processes,
          maxOutputBytes: limits.maxOutputBytes,
          maxReadBytes: limits.maxReadBytes,
          now,
          newId,
        });

  const emit = (event: HostEvent): void => {
    for (const listener of listeners) listener(event);
  };

  // ── paths ─────────────────────────────────────────────────────────────────────────────────────────

  const rel = (path: string | undefined): string => normalizeRelative(path ?? '.', options.paths);
  /** A path the file tools may touch. */
  const filePath = (path: string | undefined): string => {
    const normalized = rel(path);
    protectedPaths.check(normalized);
    return normalized;
  };
  const directory = async (path: string | undefined): Promise<string> => {
    const normalized = rel(path);
    const stat = await fs.stat(normalized);
    if (!stat) throw new ToolFailure('not_found', 'no such directory');
    if (stat.kind !== 'dir') throw new ToolFailure('not_a_directory', 'not a directory');
    return normalized;
  };

  // ── file helpers ──────────────────────────────────────────────────────────────────────────────────

  async function readText(path: string): Promise<{ readonly bytes: Uint8Array; readonly decoded: DecodedText }> {
    const stat = await fs.stat(path);
    if (!stat) throw new ToolFailure('not_found', 'no such file');
    if (stat.kind === 'dir') throw new ToolFailure('is_a_directory', 'is a directory');
    const bytes = await fs.readFile(path);
    const decoded = decodeText(bytes);
    if (decoded.binary) throw new ToolFailure('binary_file', 'the file is binary');
    return { bytes, decoded };
  }

  async function writeChecked(path: string, data: Uint8Array, createDirs: boolean): Promise<void> {
    if (data.length > limits.maxWriteBytes) {
      throw new ToolFailure('too_large', 'the content exceeds maxWriteBytes', { limit: limits.maxWriteBytes });
    }
    await fs.writeFile(path, data, { createDirs });
    touched.paths.add(path);
  }

  // ── commands ──────────────────────────────────────────────────────────────────────────────────────

  async function runCommand(
    command: string,
    cwdInput: string | undefined,
    requestedEnv: Readonly<Record<string, string>> | undefined,
    stdin: string | undefined,
    timeoutMs: number,
    signal: AbortSignal,
    onEvent: ((event: CallEvent) => void) | undefined,
  ): Promise<CmdRunOutput & { readonly cwd: string }> {
    const processes = backend.processes;
    if (!processes) throw new ToolFailure('unsupported', 'this host runs no commands');
    const cwd = await directory(cwdInput);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Aborted('timeout'));
    }, timeoutMs);
    const onCancel = () => {
      controller.abort(new Aborted('cancelled'));
    };
    signal.addEventListener('abort', onCancel, { once: true });
    const started = now();
    let bytes = 0;
    let truncated = false;
    const kept = { stdout: '', stderr: '' };
    const decoders = { stdout: new StreamDecoder(), stderr: new StreamDecoder() };
    const deliver = (stream: 'stdout' | 'stderr', text: string) => {
      if (text === '' || truncated) return;
      const size = byteLength(text);
      if (bytes + size > limits.maxOutputBytes) {
        truncated = true;
        controller.abort(new Aborted('output_limit'));
        return;
      }
      bytes += size;
      kept[stream] += text;
      onEvent?.({ kind: 'output', stream, data: text });
    };
    try {
      const exit = await processes.run({
        command,
        cwd,
        env: envPolicy.build(hostEnv, requestedEnv),
        ...(stdin === undefined ? {} : { stdin }),
        signal: controller.signal,
        onOutput: (stream, chunk) => {
          deliver(stream, decoders[stream].write(chunk));
        },
      });
      deliver('stdout', decoders.stdout.end());
      deliver('stderr', decoders.stderr.end());
      const reason: unknown = controller.signal.reason;
      const termination: Termination = controller.signal.aborted
        ? reason instanceof Aborted
          ? reason.reason
          : 'cancelled'
        : 'exit';
      return {
        exitCode: termination === 'exit' ? exit.exitCode : null,
        signal: exit.signal,
        termination,
        stdout: kept.stdout,
        stderr: kept.stderr,
        truncated,
        durationMs: Math.max(0, now() - started),
        cwd,
      };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onCancel);
    }
  }

  // ── the tools ─────────────────────────────────────────────────────────────────────────────────────

  type Impl<T extends ToolName> = (
    call: ToolCallOf<T>,
    signal: AbortSignal,
    context: CallContext,
  ) => Promise<ToolOutput<T>>;

  const impls: { readonly [T in ToolName]: Impl<T> } = {
    'fs.read': async ({ input }) => {
      const path = filePath(input.path);
      const stat = await fs.stat(path);
      if (!stat) throw new ToolFailure('not_found', 'no such file');
      if (stat.kind === 'dir') throw new ToolFailure('is_a_directory', 'is a directory');
      if (input.byteOffset !== undefined || input.byteLength !== undefined) {
        if (input.encoding !== 'base64' || input.byteOffset === undefined || input.byteLength === undefined) {
          throw new ToolFailure('invalid_input', 'byteOffset and byteLength go together, with encoding base64');
        }
        if (input.byteLength > limits.maxReadBytes) {
          throw new ToolFailure('too_large', 'byteLength exceeds maxReadBytes', { limit: limits.maxReadBytes });
        }
        const part = await fs.readRange(path, input.byteOffset, input.byteLength);
        return {
          path,
          content: toBase64(part),
          etag: etag(part),
          size: stat.size,
          binary: true,
          encoding: null,
          lineEnding: null,
          totalLines: 0,
          startLine: 0,
          endLine: 0,
          truncated: input.byteOffset + part.length < stat.size,
        };
      }
      const bytes = await fs.readFile(path);
      const tag = etag(bytes);
      if (input.encoding === 'base64') {
        if (bytes.length > limits.maxReadBytes) {
          throw new ToolFailure('too_large', 'the file exceeds maxReadBytes', { limit: limits.maxReadBytes });
        }
        const decoded = decodeText(bytes);
        return {
          path,
          content: toBase64(bytes),
          etag: tag,
          size: bytes.length,
          binary: decoded.binary,
          encoding: decoded.binary ? null : decoded.encoding,
          lineEnding: decoded.binary ? null : decoded.lineEnding,
          totalLines: decoded.binary ? 0 : splitLines(decoded.text).length,
          startLine: 0,
          endLine: 0,
          truncated: false,
        };
      }
      const decoded = decodeText(bytes);
      if (decoded.binary) throw new ToolFailure('binary_file', 'the file is binary; read it with encoding base64');
      const lines = splitLines(decoded.text);
      const start = Math.min(input.offset ?? 1, lines.length + 1);
      const wanted = lines.slice(start - 1, input.limit === undefined ? undefined : start - 1 + input.limit);
      const taken: string[] = [];
      let size = 0;
      let truncated = false;
      for (const line of wanted) {
        const lineBytes = byteLength(line) + 1;
        if (size + lineBytes > limits.maxReadBytes) {
          truncated = true;
          break;
        }
        size += lineBytes;
        taken.push(line);
      }
      const endLine = taken.length === 0 ? 0 : start + taken.length - 1;
      const toEnd = endLine === lines.length && decoded.text.endsWith('\n');
      return {
        path,
        content: taken.join('\n') + (toEnd && taken.length > 0 ? '\n' : ''),
        etag: tag,
        size: bytes.length,
        binary: false,
        encoding: decoded.encoding,
        lineEnding: decoded.lineEnding,
        totalLines: lines.length,
        startLine: taken.length === 0 ? 0 : start,
        endLine,
        truncated,
      };
    },

    'fs.write': async ({ input }) => {
      const path = filePath(input.path);
      if (path === '.') throw new ToolFailure('is_a_directory', 'the root is a directory');
      const existing = await fs.stat(path);
      if (existing?.kind === 'dir') throw new ToolFailure('is_a_directory', 'is a directory');
      const currentBytes = existing ? await fs.readFile(path) : null;
      if (input.baseEtag === null && currentBytes) throw new ToolFailure('already_exists', 'the file exists');
      if (typeof input.baseEtag === 'string' && (currentBytes === null || etag(currentBytes) !== input.baseEtag)) {
        throw new ToolFailure('conflict', 'the file changed since it was read');
      }
      const current = currentBytes ? decodeText(currentBytes) : null;
      const encoding = input.encoding ?? (current && !current.binary ? current.encoding : 'utf-8');
      const lineEnding =
        input.lineEnding ?? lineEndingToKeep(current && !current.binary ? current.lineEnding : null, 'lf');
      const data = encodeText(input.content, encoding, lineEnding);
      await writeChecked(path, data, input.createDirs ?? true);
      return { path, etag: etag(data), size: data.length, created: currentBytes === null };
    },

    'fs.edit': async ({ input }) => {
      const path = filePath(input.path);
      const { bytes, decoded } = await readText(path);
      if (etag(bytes) !== input.baseEtag) throw new ToolFailure('conflict', 'the file changed since it was read');
      let text = decoded.text;
      if (input.edits) {
        for (const [index, edit] of input.edits.entries()) {
          const first = text.indexOf(edit.oldText);
          if (first < 0)
            throw new ToolFailure('edit_no_match', `edit ${String(index)}: oldText not found`, { edit: index });
          if (edit.replaceAll === true) text = text.split(edit.oldText).join(edit.newText);
          else {
            if (text.includes(edit.oldText, first + 1)) {
              throw new ToolFailure('edit_ambiguous', `edit ${String(index)}: oldText occurs more than once`, {
                edit: index,
              });
            }
            text = text.slice(0, first) + edit.newText + text.slice(first + edit.oldText.length);
          }
        }
      } else {
        const hunks = parseHunks(input.patch ?? '');
        const patched = hunks ? applyHunks(text, hunks) : null;
        if (patched === null) throw new ToolFailure('patch_failed', 'the patch does not apply to the file');
        text = patched;
      }
      const data = encodeText(text, decoded.encoding, lineEndingToKeep(decoded.lineEnding, 'lf'));
      await writeChecked(path, data, false);
      return { path, etag: etag(data), size: data.length, hunks: diffHunks(decoded.text, text) };
    },

    'fs.list': async ({ input }, signal) => {
      const path = filePath(input.path);
      await directory(path);
      const entries: FsEntry[] = [];
      let truncated = false;
      for await (const entry of walk(fs, path, {
        includeHidden: input.includeHidden ?? true,
        respectGitignore: input.respectGitignore ?? false,
        maxDepth: input.depth ?? 1,
        allKinds: true,
        // A listing shows what is in the folder, another checkout's files included (a search skips them: ./walk.ts).
        enterCheckouts: true,
        signal,
      })) {
        if (entries.length >= limits.maxListEntries) {
          truncated = true;
          break;
        }
        const stat = await fs.lstat(entry.rel);
        const outside = entry.kind === 'symlink' ? !(await fs.linkInside(entry.rel)) : false;
        entries.push({
          name: entry.name,
          path: entry.rel,
          kind: entry.kind,
          size: entry.kind === 'file' ? (stat?.size ?? 0) : 0,
          mtimeMs: stat?.mtimeMs ?? 0,
          ...(entry.kind === 'symlink' ? { outsideRoot: outside } : {}),
        });
      }
      throwIfAborted(signal);
      return { path, entries, truncated };
    },

    'fs.glob': async ({ input }, signal) => {
      const base = filePath(input.path);
      await directory(base);
      const regex = globToRegExp(input.pattern);
      const limit = Math.min(input.limit ?? limits.maxGlobResults, limits.maxGlobResults);
      const paths: string[] = [];
      let truncated = false;
      const depth = globDepthOf(input.pattern);
      const walkOptions = {
        includeHidden: input.includeHidden ?? false,
        respectGitignore: input.respectGitignore ?? true,
        signal,
        ...(depth === undefined ? {} : { maxDepth: depth }),
      };
      // From the pattern's literal folder (./walk.ts walkStart) and no deeper than its segments reach (no `**`):
      // only what can match is walked, so `LEDGER.md` is one read of the root folder.
      const start = await walkStart(fs, base, literalDirOf(input.pattern), walkOptions);
      if (start === null) return { paths, truncated };
      for await (const entry of walk(fs, start, walkOptions)) {
        const fromBase = base === '.' ? entry.rel : entry.rel.slice(base.length + 1);
        if (!regex.test(fromBase)) continue;
        if (paths.length >= limit) {
          truncated = true;
          break;
        }
        paths.push(entry.rel);
      }
      throwIfAborted(signal);
      return { paths: paths.sort(), truncated };
    },

    'fs.grep': async ({ input }, signal) => {
      const target = filePath(input.path);
      const stat = await fs.stat(target);
      if (!stat) throw new ToolFailure('not_found', 'no such file or directory');
      let regex: RegExp;
      try {
        const source = input.literal === true ? input.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : input.pattern;
        regex = new RegExp(source, input.ignoreCase === true ? 'iu' : 'u');
      } catch {
        throw new ToolFailure('invalid_input', 'pattern: not a valid regular expression', { path: 'input.pattern' });
      }
      const include = input.glob === undefined ? () => true : pathGlobMatcher(input.glob);
      const mode = input.outputMode ?? 'matches';
      const limit = Math.min(input.limit ?? limits.maxGrepResults, limits.maxGrepResults);
      const context = input.context ?? 0;
      const matches: GrepMatch[] = [];
      const files: string[] = [];
      const counts: { path: string; count: number }[] = [];
      let searched = 0;
      let truncated = false;
      const candidates: AsyncIterable<{ readonly rel: string }> =
        stat.kind === 'dir'
          ? walk(fs, target, { includeHidden: input.includeHidden ?? false, respectGitignore: true, signal })
          : (async function* () {
              await Promise.resolve();
              yield { rel: target };
            })();
      outer: for await (const { rel: file } of candidates) {
        if (!include(file) || protectedPaths.isProtected(file)) continue;
        const fileStat = await fs.stat(file).catch(() => null);
        if (fileStat?.kind !== 'file' || fileStat.size > limits.maxGrepFileBytes) continue;
        const decoded = decodeText(await fs.readFile(file));
        if (decoded.binary) continue;
        searched += 1;
        const lines = splitLines(decoded.text);
        let count = 0;
        for (const [index, line] of lines.entries()) {
          const found = regex.exec(line);
          if (!found) continue;
          count += 1;
          if (mode === 'matches') {
            if (matches.length >= limit) {
              truncated = true;
              break outer;
            }
            matches.push({
              path: file,
              line: index + 1,
              column: found.index + 1,
              text: line.length > 500 ? line.slice(0, 500) : line,
              ...(context > 0
                ? {
                    before: lines.slice(Math.max(0, index - context), index),
                    after: lines.slice(index + 1, index + 1 + context),
                  }
                : {}),
            });
          }
        }
        if (count > 0 && mode !== 'matches') {
          if (files.length >= limit) {
            truncated = true;
            break;
          }
          files.push(file);
          counts.push({ path: file, count });
        }
      }
      throwIfAborted(signal);
      return {
        matches: [...matches].sort((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1)),
        files: mode === 'matches' ? [...new Set(matches.map((match) => match.path))].sort() : [...files].sort(),
        counts: mode === 'count' ? [...counts].sort((a, b) => (a.path < b.path ? -1 : 1)) : [],
        filesSearched: searched,
        truncated,
      };
    },

    'fs.stat': async ({ input }) => {
      const path = filePath(input.path);
      const stat = await fs.lstat(path);
      if (!stat) throw new ToolFailure('not_found', 'no such file or directory');
      if (stat.kind !== 'file')
        return { path, kind: stat.kind, size: 0, mtimeMs: stat.mtimeMs, etag: null, binary: null };
      const bytes = await fs.readFile(path);
      return {
        path,
        kind: 'file',
        size: bytes.length,
        mtimeMs: stat.mtimeMs,
        etag: etag(bytes),
        binary: decodeText(bytes).binary,
      };
    },

    'fs.move': async ({ input }) => {
      const from = filePath(input.from);
      const to = filePath(input.to);
      if (from === '.' || to === '.') throw new ToolFailure('invalid_input', 'cannot move the root');
      if (!(await fs.lstat(from))) throw new ToolFailure('not_found', 'no such file or directory');
      if ((await fs.lstat(to)) && input.overwrite !== true)
        throw new ToolFailure('already_exists', 'the target exists');
      if (to.startsWith(`${from}/`)) throw new ToolFailure('invalid_input', 'cannot move a directory into itself');
      const parent = parentOf(to);
      if (!(await fs.stat(parent))) await fs.mkdir(parent);
      await fs.rename(from, to);
      touched.paths.add(from);
      touched.paths.add(to);
      return { from, to };
    },

    'fs.delete': async ({ input }) => {
      const path = filePath(input.path);
      if (path === '.') throw new ToolFailure('invalid_input', 'cannot delete the root');
      const stat = await fs.lstat(path);
      if (!stat) throw new ToolFailure('not_found', 'no such file or directory');
      if (stat.kind === 'dir' && input.recursive !== true && (await fs.readDir(path)).length > 0) {
        throw new ToolFailure('io_error', 'the directory is not empty; pass recursive', { errno: 'ENOTEMPTY' });
      }
      await fs.remove(path, { recursive: input.recursive === true });
      touched.paths.add(path);
      return { path, kind: stat.kind };
    },

    'cmd.run': async ({ input }, signal, context) => {
      const timeoutMs = Math.min(input.timeoutMs ?? limits.defaultCommandTimeoutMs, limits.maxCommandTimeoutMs);
      const { cwd: _cwd, ...output } = await runCommand(
        input.command,
        input.cwd,
        input.env,
        input.stdin,
        timeoutMs,
        signal,
        context.onEvent,
      );
      return output;
    },

    'pty.open': async ({ input }) => {
      const adapter = backend.pty;
      if (!adapter) throw new ToolFailure('unsupported', 'this host has no terminal adapter');
      if (ptys.size >= limits.maxPtys)
        throw new ToolFailure('too_large', 'too many open terminals', { limit: limits.maxPtys });
      const cwd = await directory(input.cwd);
      const ptyId = `pty-${newId()}`;
      const pty = adapter.spawn({
        ...(input.shell === undefined ? {} : { shell: input.shell }),
        cwd,
        cols: input.cols,
        rows: input.rows,
        env: envPolicy.build(hostEnv, input.env),
      });
      ptys.set(ptyId, pty);
      pty.onData((data) => {
        emit({ kind: 'pty.output', ptyId, data });
      });
      pty.onExit((exitCode) => {
        ptys.delete(ptyId);
        emit({ kind: 'pty.exit', ptyId, exitCode });
      });
      return { ptyId, shell: pty.shell };
    },

    'pty.input': async ({ input }) => {
      const pty = ptys.get(input.ptyId);
      if (!pty) throw new ToolFailure('not_found', 'no such terminal');
      pty.write(input.data);
      return Promise.resolve({});
    },

    'pty.resize': async ({ input }) => {
      const pty = ptys.get(input.ptyId);
      if (!pty) throw new ToolFailure('not_found', 'no such terminal');
      pty.resize(input.cols, input.rows);
      return Promise.resolve({});
    },

    'pty.close': async ({ input }) => {
      const pty = ptys.get(input.ptyId);
      if (!pty) throw new ToolFailure('not_found', 'no such terminal');
      const exited = new Promise<number | null>((resolve) => {
        pty.onExit(resolve);
      });
      pty.kill();
      const exitCode = await Promise.race([
        exited,
        new Promise<null>((resolve) =>
          setTimeout(() => {
            resolve(null);
          }, 2_000),
        ),
      ]);
      ptys.delete(input.ptyId);
      return { ptyId: input.ptyId, exitCode };
    },

    'sys.stats': async (_call, signal) => {
      const stats = backend.stats;
      if (!stats) throw new ToolFailure('unsupported', 'this host cannot read machine stats');
      return stats.read(signal);
    },

    'proc.spawn': async ({ input }) => {
      if (!background) throw new ToolFailure('unsupported', 'this host runs no commands');
      const cwd = await directory(input.cwd);
      return background.spawn({
        command: input.command,
        cwd,
        env: envPolicy.build(hostEnv, input.env),
        label: input.label ?? input.command.trim().split(/\s+/)[0] ?? 'process',
      });
    },
    'proc.read': ({ input }) => {
      if (!background) return Promise.reject(new ToolFailure('unsupported', 'this host runs no commands'));
      return Promise.resolve(background.read(input));
    },
    'proc.kill': ({ input }) => {
      if (!background) return Promise.reject(new ToolFailure('unsupported', 'this host runs no commands'));
      return background.kill(input);
    },
    // Blocks until the process ends, prints a matching line or its own timeout (timed by itself, like cmd.run).
    'proc.wait': ({ input }, signal) => {
      if (!background) return Promise.reject(new ToolFailure('unsupported', 'this host runs no commands'));
      return background.wait(input, signal);
    },
    'proc.list': async ({ input }, signal) => {
      const lister = backend.processList;
      if (!lister) throw new ToolFailure('unsupported', 'this host cannot list processes');
      return lister.list(input, signal);
    },
    'fs.readImage': async ({ input }) => {
      const path = filePath(input.path);
      const stat = await fs.stat(path);
      if (!stat) throw new ToolFailure('not_found', 'no such file');
      if (stat.kind === 'dir') throw new ToolFailure('is_a_directory', 'is a directory');
      const bytes = await fs.readFile(path);
      const info = sniffImage(bytes);
      if (!info) throw new ToolFailure('invalid_input', 'not a PNG, JPEG, GIF or WebP image', { path: 'input.path' });
      const encoded = toBase64(bytes);
      if (encoded.length > limits.maxReadBytes)
        throw new ToolFailure('too_large', 'the image exceeds maxReadBytes once encoded; this host cannot scale it', {
          limit: limits.maxReadBytes,
        });
      return {
        path,
        mediaType: info.mediaType,
        data: encoded,
        width: info.width,
        height: info.height,
        size: bytes.length,
        etag: etag(bytes),
        scaled: false,
      };
    },

    'git.status': (_call, signal) => git().status(signal),
    'git.diff': async ({ input }, signal) => {
      refOrFail(input.base, 'base');
      const path = input.path === undefined ? undefined : rel(input.path);
      return git().diff({ ...input, ...(path === undefined ? {} : { path }) }, input.contextLines ?? 3, signal);
    },
    'git.commit': async ({ input }, signal) =>
      git().commit({ ...input, ...(input.paths ? { paths: input.paths.map((path) => rel(path)) } : {}) }, signal),
    'git.branch.list': (_call, signal) => git().branches(signal),
    'git.branch.create': async ({ input }, signal) => {
      refOrFail(input.name, 'name');
      refOrFail(input.from, 'from');
      return git().createBranch(input, signal);
    },
    'git.branch.switch': async ({ input }, signal) => {
      refOrFail(input.name, 'name');
      return git().switchBranch(input.name, signal);
    },
    'git.log': async ({ input }, signal) => {
      refOrFail(input.ref, 'ref');
      const path = input.path === undefined ? undefined : rel(input.path);
      return git().log({ ...input, ...(path === undefined ? {} : { path }) }, input.limit ?? 20, signal);
    },

    'test.run': async ({ input }, signal, context) => {
      const adapter = backend.tests;
      const processes = backend.processes;
      if (!adapter || !processes) throw new ToolFailure('unsupported', 'this host runs no tests');
      const command = testCommand(input.command, input.filter);
      const timeoutMs = Math.min(input.timeoutMs ?? limits.defaultTestTimeoutMs, limits.maxCommandTimeoutMs);
      const run = await runCommand(command, input.cwd, undefined, undefined, timeoutMs, signal, context.onEvent);
      const collected =
        run.termination === 'exit'
          ? await adapter.collect(
              {
                stdout: run.stdout,
                exitCode: run.exitCode,
                termination: run.termination,
                durationMs: run.durationMs,
                cwd: run.cwd,
              },
              fs,
            )
          : { format: 'none' as const, suites: [] };
      for (const suite of collected.suites) {
        for (const testCase of suite.cases) context.onEvent?.({ kind: 'test.case', case: testCase });
      }
      const summary = summarize(collected.suites, run.durationMs);
      const status: TestRunStatus =
        run.termination === 'timeout' || run.termination === 'output_limit'
          ? 'timed_out'
          : run.termination === 'cancelled'
            ? 'cancelled'
            : summary.failed > 0
              ? 'failed'
              : summary.total > 0
                ? run.exitCode === 0
                  ? 'passed'
                  : 'error'
                : run.exitCode === 0
                  ? 'passed'
                  : 'failed';
      const output = (run.stdout + run.stderr).slice(-64 * 1024);
      const result: TestRunOutput = {
        status,
        summary,
        suites: collected.suites,
        format: collected.format,
        exitCode: run.exitCode,
        output,
      };
      return result;
    },

    'checkpoint.create': async ({ input }, signal) => {
      const paths = new Set(touched.paths);
      for (const path of input.paths ?? []) paths.add(filePath(path));
      const files: CheckpointFile[] = [];
      const contents = new Map<string, Uint8Array | null>();
      for (const path of [...paths].sort()) {
        const stat = await fs.lstat(path);
        if (stat?.kind === 'dir') continue;
        if (stat?.kind === 'file') {
          const bytes = await fs.readFile(path);
          contents.set(path, bytes);
          files.push({ path, existed: true, etag: etag(bytes) });
        } else if (!stat) {
          contents.set(path, null);
          files.push({ path, existed: false, etag: null });
        }
      }
      // A store (the git one: a hidden ref per checkpoint) keeps the snapshot itself; otherwise this host's memory.
      if (backend.checkpoints)
        return backend.checkpoints.create({ label: input.label ?? '', createdAt: now(), files }, signal);
      const checkpoint: Checkpoint = {
        checkpointId: `cp-${newId()}`,
        label: input.label ?? '',
        createdAt: now(),
        files,
      };
      checkpoints.set(checkpoint.checkpointId, { checkpoint, contents });
      return checkpoint;
    },

    'checkpoint.restore': async ({ input }, signal) => {
      const restored: string[] = [];
      const deleted: string[] = [];
      // Files changed after the checkpoint that it does not know: deleted if they did not exist then.
      const removeIfThere = async (path: string): Promise<void> => {
        if (await fs.lstat(path)) {
          await fs.remove(path, { recursive: false });
          deleted.push(path);
        }
        touched.paths.add(path);
      };
      if (backend.checkpoints) {
        const checkpoint = await backend.checkpoints.get(input.checkpointId, signal);
        if (!checkpoint) throw new ToolFailure('not_found', 'no such checkpoint');
        const existed = checkpoint.files.filter((file) => file.existed).map((file) => file.path);
        await backend.checkpoints.restore(checkpoint.checkpointId, existed, signal);
        restored.push(...existed);
        for (const path of existed) touched.paths.add(path);
        for (const file of checkpoint.files) if (!file.existed) await removeIfThere(file.path);
        return { checkpointId: input.checkpointId, restored, deleted };
      }
      const stored = checkpoints.get(input.checkpointId);
      if (!stored) throw new ToolFailure('not_found', 'no such checkpoint');
      for (const [path, bytes] of stored.contents) {
        if (bytes === null) {
          await removeIfThere(path);
        } else {
          await fs.writeFile(path, bytes, { createDirs: true });
          restored.push(path);
          touched.paths.add(path);
        }
      }
      return { checkpointId: input.checkpointId, restored, deleted };
    },

    ...lsp.impls,
    'checkpoint.list': async (_call, signal) => {
      if (backend.checkpoints) return { checkpoints: [...(await backend.checkpoints.list(signal))] };
      return Promise.resolve({
        checkpoints: [...checkpoints.values()]
          .map((stored) => stored.checkpoint)
          .sort((a, b) => a.createdAt - b.createdAt),
      });
    },
  };

  function git(): NonNullable<HostBackend['git']> {
    if (!backend.git) throw new ToolFailure('unsupported', 'this host has no git');
    return backend.git;
  }

  function testCommand(command: string | undefined, filter: string | undefined): string {
    const base = command ?? backend.tests?.defaultCommand ?? null;
    if (base === null)
      throw new ToolFailure('invalid_input', 'no test command configured; pass command', { path: 'input.command' });
    return filter === undefined ? base : `${base} ${backend.processes?.quote(filter) ?? filter}`;
  }

  /** The one line the gate and the audit log show (`planSafe`: the in-process caller proved a `cmd.run` only reads). */
  function summaryOf(call: ToolCall, planSafe = false): CallSummary {
    switch (call.tool) {
      case 'cmd.run':
        return {
          target: redact(call.input.command),
          command: call.input.command,
          cwd: rel(call.input.cwd),
          ...(planSafe ? { planSafe: true } : {}),
        };
      case 'test.run': {
        const command = testCommand(call.input.command, call.input.filter);
        return { target: redact(command), command, cwd: rel(call.input.cwd) };
      }
      case 'pty.open':
        return { target: call.input.shell ?? 'terminal', cwd: rel(call.input.cwd) };
      case 'fs.move':
        return { target: `${rel(call.input.from)} → ${rel(call.input.to)}` };
      case 'git.commit':
        return { target: redact(call.input.message.split('\n')[0] ?? '') };
      case 'git.branch.create':
      case 'git.branch.switch':
        return { target: call.input.name };
      case 'checkpoint.restore':
        return { target: call.input.checkpointId };
      case 'proc.spawn':
        return { target: redact(call.input.command), command: call.input.command, cwd: rel(call.input.cwd) };
      case 'proc.list':
        return { target: call.input.port === undefined ? (call.input.name ?? '.') : String(call.input.port) };
      case 'proc.read':
      case 'proc.kill':
      case 'proc.wait':
        return { target: call.input.procId };
      case 'fs.readImage':
      case 'lsp.definition':
      case 'lsp.references':
      case 'lsp.hover':
      case 'lsp.symbols':
        return { target: rel(call.input.path) };
      case 'lsp.diagnostics':
        return {
          target: call.input.paths
            .map((path) => rel(path))
            .join(', ')
            .slice(0, 300),
        };
      case 'pty.input':
      case 'pty.resize':
      case 'pty.close':
        return { target: call.input.ptyId };
      case 'fs.read':
      case 'fs.write':
      case 'fs.edit':
      case 'fs.stat':
      case 'fs.delete':
        return { target: rel(call.input.path) };
      case 'fs.list':
      case 'fs.glob':
      case 'fs.grep':
        return { target: rel(call.input.path) };
      case 'git.diff':
      case 'git.log':
        return { target: call.input.path === undefined ? '.' : rel(call.input.path) };
      case 'git.status':
      case 'git.branch.list':
      case 'checkpoint.create':
      case 'checkpoint.list':
      case 'sys.stats':
        return { target: '.' };
    }
  }

  function record(
    call: IncomingCall,
    tool: ToolName | null,
    decision: AuditDecision,
    target: string,
    started: number,
    result: ToolResult,
  ): void {
    const entry = {
      at: started,
      callId: call.id,
      tool: tool ?? call.tool.slice(0, 100),
      category: tool === null ? null : TOOL_CATEGORIES[tool],
      mode: gate.mode,
      decision,
      target,
      outcome: result.ok ? ('ok' as const) : ('error' as const),
      ...(result.ok ? {} : { errorCode: result.error.code }),
      durationMs: Math.max(0, now() - started),
    };
    audit.record(entry);
    options.audit?.record(entry);
  }

  async function call(incoming: IncomingCall, context: CallContext = {}): Promise<ToolResult> {
    const started = now();
    let parsed: ToolCall;
    let summary: CallSummary;
    try {
      parsed = validateCall(incoming.id, incoming.tool, incoming.input);
      if (!tools.includes(parsed.tool))
        throw new ToolFailure('unsupported', `${parsed.tool} is not available on this host`);
      summary = summaryOf(parsed, context.planSafe === true);
    } catch (error) {
      const result: ToolResult = { ok: false, error: errorOf(error) };
      record(incoming, null, 'policy', '', started, result);
      return result;
    }
    const cancel = new AbortController();
    const links = [context.signal, lifetime.signal].filter((signal): signal is AbortSignal => signal !== undefined);
    const onAbort = () => {
      cancel.abort(new Aborted('cancelled'));
    };
    for (const signal of links) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    let decision: AuditDecision = 'policy';
    let result: ToolResult;
    try {
      const verdict = await raceAbort(
        gate.decide(parsed, summary, cancel.signal, context.grant === true),
        cancel.signal,
      );
      decision = verdict.decision;
      if (!verdict.allowed) result = { ok: false, error: verdict.error };
      else {
        // Commands, tests and a process wait time themselves (their result says so); the rest race a timer here.
        const own = parsed.tool === 'cmd.run' || parsed.tool === 'test.run' || parsed.tool === 'proc.wait';
        const timed = new AbortController();
        const timer = own
          ? undefined
          : setTimeout(() => {
              timed.abort(new Aborted('timeout'));
            }, incoming.timeoutMs ?? limits.defaultToolTimeoutMs);
        const forward = () => {
          timed.abort(cancel.signal.reason);
        };
        cancel.signal.addEventListener('abort', forward, { once: true });
        try {
          const impl = impls[parsed.tool] as Impl<ToolName>;
          const run = impl(parsed, own ? cancel.signal : timed.signal, context);
          const output = own ? await run : await raceAbort(run, timed.signal);
          result = { ok: true, output };
        } finally {
          clearTimeout(timer);
          cancel.signal.removeEventListener('abort', forward);
        }
      }
    } catch (error) {
      result = { ok: false, error: errorOf(error) };
    } finally {
      for (const signal of links) signal.removeEventListener('abort', onAbort);
    }
    record(incoming, parsed.tool, decision, summary.target, started, result);
    return result;
  }

  return {
    hello: (): Omit<HostHello, 'type'> => ({
      protocol: formatVersion(TOOL_PROTOCOL_VERSION),
      host: { name: options.name, version: options.version, platform: options.platform },
      tools,
      limits,
      permissionMode: gate.mode,
      ...(options.enforcement === undefined ? {} : { enforcement: options.enforcement }),
    }),
    call,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    permissions: gate,
    audit,
    async dispose() {
      lifetime.abort();
      for (const pty of ptys.values()) pty.kill();
      ptys.clear();
      await background?.dispose();
      await lsp.dispose();
    },
  };
}
