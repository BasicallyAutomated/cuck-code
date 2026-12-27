/**
 * Input validation: what a host checks before it runs anything (the inputs come from a model, through a server:
 * untrusted). Hand-written and dependency-free so every host can mirror it field for field; an unknown field is
 * refused (a host must not silently ignore an input whose meaning it does not know). Failures are
 * `invalid_input` with `details.path` (`input.edits.0.oldText`). Paths are only type-checked here; confinement is
 * the host's job (../policy/paths.ts and the host's file system).
 */
import { ToolFailure } from './errors.ts';
import { isPermissionDecision } from './permissions.ts';
import { LSP_LIMITS, type LspPositionInput } from './lsp.ts';
import type { ClientMessage } from './messages.ts';
import {
  isToolName,
  MAX_PROC_WAIT_MS,
  type CmdRunInput,
  type FsEditInput,
  type FsGrepInput,
  type FsReadInput,
  type FsWriteInput,
  type GitDiffInput,
  type LineEnding,
  type TextEdit,
  type TextEncodingName,
  type ToolCall,
  type ToolInput,
  type ToolName,
} from './tools.ts';

/** The longest string field a host accepts besides file content (paths, patterns, commands). */
export const MAX_FIELD_LENGTH = 32_768;
/** The longest path. */
export const MAX_PATH_LENGTH = 4_096;
const MAX_EDITS = 100;
const MAX_PATHS = 1_000;
const MAX_ENV = 100;
const MAX_TERMINAL = 1_000;

const ENCODINGS = ['utf-8', 'utf-8-bom', 'utf-16le', 'utf-16be'] as const satisfies readonly TextEncodingName[];
const LINE_ENDINGS = ['lf', 'crlf'] as const satisfies readonly LineEnding[];
const READ_ENCODINGS = ['text', 'base64'] as const;
const GREP_MODES = ['matches', 'files', 'count'] as const;
const PROC_SIGNALS = ['term', 'kill'] as const;

function fail(path: string, message: string): never {
  throw new ToolFailure('invalid_input', `${path}: ${message}`, { path });
}

/** Reads the fields of one input object; `done()` refuses the ones nobody read. */
class Fields {
  readonly #raw: Readonly<Record<string, unknown>>;
  readonly #path: string;
  readonly #seen = new Set<string>();

  constructor(raw: unknown, path: string) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) fail(path, 'expected an object');
    this.#raw = raw as Readonly<Record<string, unknown>>;
    this.#path = path;
  }

  #get(key: string): unknown {
    this.#seen.add(key);
    return Object.hasOwn(this.#raw, key) ? this.#raw[key] : undefined;
  }

  #at(key: string): string {
    return `${this.#path}.${key}`;
  }

  str(key: string, options: { readonly min?: number; readonly max?: number } = {}): string {
    const value = this.#get(key);
    if (typeof value !== 'string') fail(this.#at(key), 'expected a string');
    if (value.length < (options.min ?? 0)) fail(this.#at(key), 'too short');
    if (value.length > (options.max ?? MAX_FIELD_LENGTH)) fail(this.#at(key), 'too long');
    if (value.includes('\0') && options.max !== Number.POSITIVE_INFINITY) fail(this.#at(key), 'contains NUL');
    return value;
  }

  optStr(key: string, options: { readonly min?: number; readonly max?: number } = {}): string | undefined {
    return this.#get(key) === undefined ? undefined : this.str(key, options);
  }

  path(key: string): string {
    return this.str(key, { min: 1, max: MAX_PATH_LENGTH });
  }

  optPath(key: string): string | undefined {
    return this.#get(key) === undefined ? undefined : this.path(key);
  }

  /** File content: any length (the host checks its byte limit), NUL allowed. */
  content(key: string): string {
    return this.str(key, { max: Number.POSITIVE_INFINITY });
  }

  int(key: string, min: number, max: number): number {
    const value = this.#get(key);
    if (typeof value !== 'number' || !Number.isInteger(value)) fail(this.#at(key), 'expected an integer');
    if (value < min || value > max) fail(this.#at(key), `out of range ${String(min)}–${String(max)}`);
    return value;
  }

  optInt(key: string, min: number, max: number): number | undefined {
    return this.#get(key) === undefined ? undefined : this.int(key, min, max);
  }

  optBool(key: string): boolean | undefined {
    const value = this.#get(key);
    if (value === undefined) return undefined;
    if (typeof value !== 'boolean') fail(this.#at(key), 'expected a boolean');
    return value;
  }

  optEnum<const T extends string>(key: string, values: readonly T[]): T | undefined {
    const value = this.#get(key);
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
      fail(this.#at(key), `expected one of ${values.join(', ')}`);
    }
    return value as T;
  }

  optPaths(key: string): readonly string[] | undefined {
    const value = this.#get(key);
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.length > MAX_PATHS) fail(this.#at(key), 'expected an array of paths');
    return value.map((item: unknown, index) => {
      if (typeof item !== 'string' || item.length === 0 || item.length > MAX_PATH_LENGTH || item.includes('\0')) {
        fail(`${this.#at(key)}.${String(index)}`, 'expected a path');
      }
      return item;
    });
  }

  optEnv(key: string): Readonly<Record<string, string>> | undefined {
    const value = this.#get(key);
    if (value === undefined) return undefined;
    const fields = new Fields(value, this.#at(key));
    const names = fields.keys();
    if (names.length > MAX_ENV) fail(this.#at(key), 'too many variables');
    const out: Record<string, string> = {};
    for (const name of names) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) fail(`${this.#at(key)}.${name}`, 'not a variable name');
      out[name] = fields.str(name, { max: MAX_FIELD_LENGTH });
    }
    fields.done();
    return out;
  }

  /** `string | null`, required to be present only when `required`. */
  optNullableStr(key: string): string | null | undefined {
    const value = this.#get(key);
    if (value === undefined) return undefined;
    if (value === null) return null;
    return this.str(key, { min: 1, max: 200 });
  }

  raw(key: string): unknown {
    return this.#get(key);
  }

  keys(): string[] {
    return Object.keys(this.#raw);
  }

  done(): void {
    for (const key of Object.keys(this.#raw)) {
      if (!this.#seen.has(key)) fail(this.#at(key), 'unknown field');
    }
  }
}

/** `{ a: x, b: undefined }` → `{ a: x }` (exact optional properties: absent, never undefined). */
function defined<T extends object>(value: { readonly [K in keyof T]-?: T[K] | undefined }): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

function edits(raw: unknown, path: string): readonly TextEdit[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_EDITS) fail(path, 'expected 1–100 edits');
  return raw.map((item: unknown, index): TextEdit => {
    const fields = new Fields(item, `${path}.${String(index)}`);
    const edit = defined<TextEdit>({
      oldText: fields.content('oldText'),
      newText: fields.content('newText'),
      replaceAll: fields.optBool('replaceAll'),
    });
    if (edit.oldText.length === 0) fail(`${path}.${String(index)}.oldText`, 'empty');
    fields.done();
    return edit;
  });
}

type Validators = { readonly [T in ToolName]: (fields: Fields) => ToolInput<T> };

const VALIDATORS: Validators = {
  'fs.read': (f) =>
    defined<FsReadInput>({
      path: f.path('path'),
      offset: f.optInt('offset', 1, Number.MAX_SAFE_INTEGER),
      limit: f.optInt('limit', 1, Number.MAX_SAFE_INTEGER),
      encoding: f.optEnum('encoding', READ_ENCODINGS),
      byteOffset: f.optInt('byteOffset', 0, Number.MAX_SAFE_INTEGER),
      byteLength: f.optInt('byteLength', 1, Number.MAX_SAFE_INTEGER),
    }),
  'fs.write': (f) =>
    defined<FsWriteInput>({
      path: f.path('path'),
      content: f.content('content'),
      baseEtag: f.optNullableStr('baseEtag'),
      encoding: f.optEnum('encoding', ENCODINGS),
      lineEnding: f.optEnum('lineEnding', LINE_ENDINGS),
      createDirs: f.optBool('createDirs'),
    }),
  'fs.edit': (f) => {
    const input = defined<FsEditInput>({
      path: f.path('path'),
      baseEtag: f.str('baseEtag', { min: 1, max: 200 }),
      edits: f.raw('edits') === undefined ? undefined : edits(f.raw('edits'), 'input.edits'),
      patch: f.optStr('patch', { min: 1, max: Number.POSITIVE_INFINITY }),
    });
    if ((input.edits === undefined) === (input.patch === undefined)) fail('input', 'exactly one of edits and patch');
    return input;
  },
  'fs.list': (f) =>
    defined<ToolInput<'fs.list'>>({
      path: f.optPath('path'),
      depth: f.optInt('depth', 1, 5),
      includeHidden: f.optBool('includeHidden'),
      respectGitignore: f.optBool('respectGitignore'),
    }),
  'fs.glob': (f) =>
    defined<ToolInput<'fs.glob'>>({
      pattern: f.str('pattern', { min: 1, max: 1_000 }),
      path: f.optPath('path'),
      includeHidden: f.optBool('includeHidden'),
      respectGitignore: f.optBool('respectGitignore'),
      limit: f.optInt('limit', 1, 100_000),
    }),
  'fs.grep': (f) =>
    defined<FsGrepInput>({
      pattern: f.str('pattern', { min: 1, max: 1_000 }),
      path: f.optPath('path'),
      glob: f.optStr('glob', { min: 1, max: 1_000 }),
      ignoreCase: f.optBool('ignoreCase'),
      literal: f.optBool('literal'),
      context: f.optInt('context', 0, 10),
      outputMode: f.optEnum('outputMode', GREP_MODES),
      includeHidden: f.optBool('includeHidden'),
      limit: f.optInt('limit', 1, 100_000),
    }),
  'fs.stat': (f) => ({ path: f.path('path') }),
  'fs.move': (f) =>
    defined<ToolInput<'fs.move'>>({ from: f.path('from'), to: f.path('to'), overwrite: f.optBool('overwrite') }),
  'fs.delete': (f) => defined<ToolInput<'fs.delete'>>({ path: f.path('path'), recursive: f.optBool('recursive') }),
  'cmd.run': (f) =>
    defined<CmdRunInput>({
      command: f.str('command', { min: 1 }),
      cwd: f.optPath('cwd'),
      timeoutMs: f.optInt('timeoutMs', 1, 24 * 3_600_000),
      env: f.optEnv('env'),
      stdin: f.optStr('stdin', { max: Number.POSITIVE_INFINITY }),
    }),
  'pty.open': (f) =>
    defined<ToolInput<'pty.open'>>({
      cols: f.int('cols', 1, MAX_TERMINAL),
      rows: f.int('rows', 1, MAX_TERMINAL),
      cwd: f.optPath('cwd'),
      shell: f.optStr('shell', { min: 1, max: 1_000 }),
      env: f.optEnv('env'),
    }),
  'pty.input': (f) => ({ ptyId: f.str('ptyId', { min: 1, max: 200 }), data: f.str('data', { max: 1_000_000 }) }),
  'pty.resize': (f) => ({
    ptyId: f.str('ptyId', { min: 1, max: 200 }),
    cols: f.int('cols', 1, MAX_TERMINAL),
    rows: f.int('rows', 1, MAX_TERMINAL),
  }),
  'pty.close': (f) => ({ ptyId: f.str('ptyId', { min: 1, max: 200 }) }),
  'git.status': () => ({}),
  'git.diff': (f) =>
    defined<GitDiffInput>({
      path: f.optPath('path'),
      staged: f.optBool('staged'),
      base: f.optStr('base', { min: 1, max: 250 }),
      contextLines: f.optInt('contextLines', 0, 20),
    }),
  'git.commit': (f) =>
    defined<ToolInput<'git.commit'>>({
      message: f.str('message', { min: 1, max: 10_000 }),
      paths: f.optPaths('paths'),
      allowEmpty: f.optBool('allowEmpty'),
    }),
  'git.branch.list': () => ({}),
  'git.branch.create': (f) =>
    defined<ToolInput<'git.branch.create'>>({
      name: f.str('name', { min: 1, max: 250 }),
      from: f.optStr('from', { min: 1, max: 250 }),
      switch: f.optBool('switch'),
    }),
  'git.branch.switch': (f) => ({ name: f.str('name', { min: 1, max: 250 }) }),
  'git.log': (f) =>
    defined<ToolInput<'git.log'>>({
      limit: f.optInt('limit', 1, 200),
      path: f.optPath('path'),
      ref: f.optStr('ref', { min: 1, max: 250 }),
    }),
  'test.run': (f) =>
    defined<ToolInput<'test.run'>>({
      command: f.optStr('command', { min: 1 }),
      filter: f.optStr('filter', { min: 1, max: 1_000 }),
      cwd: f.optPath('cwd'),
      timeoutMs: f.optInt('timeoutMs', 1, 24 * 3_600_000),
    }),
  'checkpoint.create': (f) =>
    defined<ToolInput<'checkpoint.create'>>({ label: f.optStr('label', { max: 200 }), paths: f.optPaths('paths') }),
  'checkpoint.restore': (f) => ({ checkpointId: f.str('checkpointId', { min: 1, max: 200 }) }),
  'checkpoint.list': () => ({}),
  'sys.stats': () => ({}),
  'proc.spawn': (f) =>
    defined<ToolInput<'proc.spawn'>>({
      command: f.str('command', { min: 1 }),
      cwd: f.optPath('cwd'),
      env: f.optEnv('env'),
      label: f.optStr('label', { min: 1, max: 200 }),
    }),
  'proc.read': (f) =>
    defined<ToolInput<'proc.read'>>({
      procId: f.str('procId', { min: 1, max: 200 }),
      offset: f.optInt('offset', 0, Number.MAX_SAFE_INTEGER),
      limit: f.optInt('limit', 1, Number.MAX_SAFE_INTEGER),
    }),
  'proc.kill': (f) =>
    defined<ToolInput<'proc.kill'>>({
      procId: f.str('procId', { min: 1, max: 200 }),
      tree: f.optBool('tree'),
      signal: f.optEnum('signal', PROC_SIGNALS),
    }),
  'proc.list': (f) =>
    defined<ToolInput<'proc.list'>>({
      port: f.optInt('port', 1, 65_535),
      name: f.optStr('name', { min: 1, max: 200 }),
    }),
  'proc.wait': (f) =>
    defined<ToolInput<'proc.wait'>>({
      procId: f.str('procId', { min: 1, max: 200 }),
      until: f.optStr('until', { min: 1, max: 1_000 }),
      offset: f.optInt('offset', 0, Number.MAX_SAFE_INTEGER),
      timeoutMs: f.optInt('timeoutMs', 1, MAX_PROC_WAIT_MS),
    }),
  'fs.readImage': (f) =>
    defined<ToolInput<'fs.readImage'>>({ path: f.path('path'), maxEdge: f.optInt('maxEdge', 16, 16_384) }),
  // protocol 1.4 (A5.4, ./lsp.ts)
  'lsp.definition': (f) => lspPosition(f),
  'lsp.references': (f) =>
    defined<ToolInput<'lsp.references'>>({
      ...lspPosition(f),
      includeDeclaration: f.optBool('includeDeclaration'),
      limit: f.optInt('limit', 1, LSP_LIMITS.maxLocations),
    }),
  'lsp.hover': (f) => lspPosition(f),
  'lsp.symbols': (f) => ({ path: f.path('path') }),
  'lsp.diagnostics': (f) => {
    const paths = f.optPaths('paths');
    if (paths === undefined || paths.length === 0 || paths.length > LSP_LIMITS.maxDiagnosticPaths)
      fail('input.paths', `expected 1–${String(LSP_LIMITS.maxDiagnosticPaths)} paths`);
    return defined<ToolInput<'lsp.diagnostics'>>({ paths, waitMs: f.optInt('waitMs', 0, LSP_LIMITS.maxWaitMs) });
  },
};

function lspPosition(f: Fields): LspPositionInput {
  return {
    path: f.path('path'),
    line: f.int('line', 1, LSP_LIMITS.maxPosition),
    column: f.int('column', 1, LSP_LIMITS.maxPosition),
  };
}

/** Checks a tool's input; throws ToolFailure (`invalid_input`, or `unknown_tool`). */
export function validateInput<T extends ToolName>(tool: T, input: unknown): ToolInput<T> {
  const validator = VALIDATORS[tool] as (fields: Fields) => ToolInput<T>;
  const fields = new Fields(input ?? {}, 'input');
  const value = validator(fields);
  fields.done();
  return value;
}

/** Checks a whole call (`{ id, tool, input }`); throws ToolFailure. */
export function validateCall(id: string, tool: unknown, input: unknown): ToolCall {
  if (!isToolName(tool)) throw new ToolFailure('unknown_tool', `no tool named ${String(tool).slice(0, 100)}`);
  return { id, tool, input: validateInput(tool, input) } as ToolCall;
}

/** Parses one client frame (a host's first line of defence); throws ToolFailure (`protocol_error`). */
export function parseClientMessage(text: string): ClientMessage {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ToolFailure('protocol_error', 'frame is not JSON');
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new ToolFailure('protocol_error', 'frame is not an object');
  }
  const frame = json as Readonly<Record<string, unknown>>;
  const id = frame['id'];
  switch (frame['type']) {
    case 'hello': {
      const client = frame['client'] as Readonly<Record<string, unknown>> | undefined;
      if (typeof frame['protocol'] !== 'string' || typeof client?.['name'] !== 'string') break;
      return {
        type: 'hello',
        protocol: frame['protocol'],
        client: { name: client['name'], version: typeof client['version'] === 'string' ? client['version'] : '' },
      };
    }
    case 'call': {
      if (typeof id !== 'string' || id.length === 0 || id.length > 200 || typeof frame['tool'] !== 'string') break;
      const timeout = frame['timeoutMs'];
      if (timeout !== undefined && (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout < 1)) break;
      return {
        type: 'call',
        id,
        tool: frame['tool'],
        input: frame['input'],
        ...(typeof timeout === 'number' ? { timeoutMs: timeout } : {}),
      };
    }
    case 'cancel':
      if (typeof id !== 'string') break;
      return { type: 'cancel', id };
    case 'permission.reply': {
      const requestId = frame['requestId'];
      const decision = frame['decision'];
      if (typeof requestId !== 'string' || !isPermissionDecision(decision)) break;
      return { type: 'permission.reply', requestId, decision };
    }
    case 'shutdown':
      return { type: 'shutdown' };
    default:
      throw new ToolFailure('protocol_error', 'unknown message type');
  }
  throw new ToolFailure('protocol_error', `malformed ${frame['type']} message`);
}
