/**
 * Language-server tools (protocol 1.4, A5.4) on every host that ships them, against a real TypeScript project and
 * the real `typescript-language-server`: definition and references land on the right file:line ranges, hover and
 * symbols read the code, a planted type error appears as a diagnostic after an edit and disappears after the fix,
 * an answer always describes the file as it is NOW (never a stale snapshot), a path outside the project is refused,
 * and a host with no language server never announces the tools. The same cases run on the Node host (in process
 * and over the wire) and on the Rust host when `TOOL_HOST_RUST_BIN` names its binary.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryToolHost } from '../../../packages/tool-host/src/memory/index.ts';
import { formatVersion, TOOL_PROTOCOL_VERSION } from '../../../packages/tool-host/src/protocol/version.ts';
import {
  TOOLS_ADDED_IN_1_4,
  type ToolInput,
  type ToolName,
  type ToolOutput,
  type ToolResult,
} from '../../../packages/tool-host/src/protocol/tools.ts';
import type { LspDiagnosticsOutput, LspLocationsOutput } from '../../../packages/tool-host/src/protocol/lsp.ts';
import { AT, hasLanguageServer, lspFixture, MAIN_BROKEN_FROM, MAIN_BROKEN_TO } from './fixture.ts';
import { lspHosts, type LspHost } from './hosts.ts';

const SLOW = 90_000;
const run = hasLanguageServer() ? describe : describe.skip;

/** A call that must succeed, typed by its tool. */
async function ask<T extends ToolName>(
  host: LspHost,
  tool: T,
  input: ToolInput<T>,
  timeoutMs?: number,
): Promise<ToolOutput<T>> {
  const result = await host.call(tool, input, timeoutMs);
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.output;
}

function code(result: ToolResult): string {
  return result.ok ? 'ok' : result.error.code;
}

const where = (output: LspLocationsOutput) =>
  output.locations.map(
    (location) => `${location.path}:${String(location.range.start.line)}:${String(location.range.start.column)}`,
  );

async function etagOf(host: LspHost, path: string): Promise<string> {
  const stat = await ask(host, 'fs.stat', { path });
  if (stat.etag === null) throw new Error(`${path} is not a file`);
  return stat.etag;
}

async function replaceIn(host: LspHost, path: string, from: string, to: string): Promise<void> {
  const etag = await etagOf(host, path);
  await ask(host, 'fs.edit', { path, baseEtag: etag, edits: [{ oldText: from, newText: to }] });
}

async function diagnostics(host: LspHost, path: string): Promise<LspDiagnosticsOutput['files'][number]> {
  const out = await ask(host, 'lsp.diagnostics', { paths: [path], waitMs: 20_000 }, 60_000);
  const file = out.files[0];
  if (file === undefined) throw new Error('no file in the answer');
  return file;
}

describe.each(lspHosts())('language-server tools: %s', (_name, factory) => {
  run('with the TypeScript server', () => {
    let host: LspHost;
    beforeAll(async () => {
      host = await factory(lspFixture(), true);
    }, SLOW);
    afterAll(async () => {
      await host.cleanup();
    }, SLOW);

    it('announces the protocol version and the five lsp tools', () => {
      expect(host.hello.protocol).toBe(formatVersion(TOOL_PROTOCOL_VERSION));
      for (const tool of TOOLS_ADDED_IN_1_4) expect(host.hello.tools).toContain(tool);
    });

    it(
      'goes to the definition in another file, at its exact range',
      async () => {
        const found = await ask(host, 'lsp.definition', AT.addInTotal, 60_000);
        expect(found.server).toBe('typescript');
        expect(where(found)).toEqual(['src/math.ts:1:17']);
        expect(found.locations[0]?.range.end).toEqual({ line: 1, column: 20 });
      },
      SLOW,
    );

    it(
      'finds every reference, across files',
      async () => {
        const found = await ask(host, 'lsp.references', AT.addDeclaration, 60_000);
        expect(new Set(where(found))).toEqual(
          new Set(['src/math.ts:1:17', 'src/main.ts:1:10', 'src/main.ts:4:23', 'src/main.ts:7:30']),
        );
        const withoutDeclaration = await ask(
          host,
          'lsp.references',
          { ...AT.addDeclaration, includeDeclaration: false },
          60_000,
        );
        expect(where(withoutDeclaration)).not.toContain('src/math.ts:1:17');
        const limited = await ask(host, 'lsp.references', { ...AT.addDeclaration, limit: 2 });
        expect(limited.locations).toHaveLength(2);
        expect(limited.truncated).toBe(true);
      },
      SLOW,
    );

    it(
      'hovers a type and lists a file’s symbols',
      async () => {
        const hover = await ask(host, 'lsp.hover', AT.total, 60_000);
        expect(hover.text).toContain('const total: number');
        expect(hover.range?.start).toEqual({ line: 7, column: 14 });
        const symbols = await ask(host, 'lsp.symbols', { path: 'src/main.ts' }, 60_000);
        const byName = new Map(symbols.symbols.map((symbol) => [symbol.name, symbol]));
        expect(byName.get('area')?.kind).toBe('function');
        expect(byName.get('area')?.range.start.line).toBe(3);
        expect(byName.get('total')?.selection.start).toEqual({ line: 7, column: 14 });
      },
      SLOW,
    );

    it(
      'reports a planted type error after an edit, against the new content, and clears it after the fix',
      async () => {
        const clean = await diagnostics(host, 'src/main.ts');
        expect(clean.settled).toBe(true);
        expect(clean.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);

        await replaceIn(host, 'src/main.ts', MAIN_BROKEN_FROM, MAIN_BROKEN_TO);
        const broken = await diagnostics(host, 'src/main.ts');
        // The answer describes the file as it is now: its etag, and the error the edit planted.
        expect(broken.etag).toBe(await etagOf(host, 'src/main.ts'));
        expect(broken.etag).not.toBe(clean.etag);
        expect(broken.settled).toBe(true);
        const errors = broken.diagnostics.filter((item) => item.severity === 'error');
        expect(errors.map((item) => item.code)).toContain('2345');
        expect(errors.find((item) => item.code === '2345')?.range.start.line).toBe(7);

        await replaceIn(host, 'src/main.ts', MAIN_BROKEN_TO, MAIN_BROKEN_FROM);
        const fixed = await diagnostics(host, 'src/main.ts');
        expect(fixed.etag).toBe(clean.etag);
        expect(fixed.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
      },
      SLOW,
    );

    it(
      'answers a definition against the file as it is now, not the copy the server had',
      async () => {
        await replaceIn(host, 'src/math.ts', 'export function add', '// moved down a line\nexport function add');
        const found = await ask(host, 'lsp.definition', AT.addInTotal, 60_000);
        expect(where(found)).toEqual(['src/math.ts:2:17']);
        await replaceIn(host, 'src/math.ts', '// moved down a line\nexport function add', 'export function add');
        const back = await ask(host, 'lsp.definition', AT.addInTotal, 60_000);
        expect(where(back)).toEqual(['src/math.ts:1:17']);
      },
      SLOW,
    );

    it(
      'refuses a path outside the project, through .. or a symlink, and reads nothing there',
      async () => {
        expect(code(await host.call('lsp.definition', { path: '../outside/secret.ts', line: 1, column: 14 }))).toBe(
          'outside_root',
        );
        expect(code(await host.call('lsp.symbols', { path: 'src/escape.ts' }))).toBe('outside_root');
        expect(code(await host.call('lsp.diagnostics', { paths: ['src/escape.ts'] }))).toBe('outside_root');
        expect(
          code(await host.call('lsp.hover', { path: `${host.root}/../outside/secret.ts`, line: 1, column: 14 })),
        ).toBe('outside_root');
      },
      SLOW,
    );

    it(
      'leaves out a definition outside the project and counts it, never showing its path',
      async () => {
        const found = await ask(host, 'lsp.definition', AT.mathMax, 60_000);
        expect(found.locations).toEqual([]);
        expect(found.outsideRoot).toBeGreaterThanOrEqual(1);
      },
      SLOW,
    );

    it(
      'refuses a protected file, like every file tool',
      async () => {
        expect(code(await host.call('lsp.symbols', { path: 'src/private.ts' }))).toBe('protected_path');
        expect(code(await host.call('lsp.diagnostics', { paths: ['src/private.ts'] }))).toBe('protected_path');
      },
      SLOW,
    );

    it(
      'says when no server handles a file, and never that it has no problems',
      async () => {
        expect(code(await host.call('lsp.symbols', { path: 'README.md' }))).toBe('unsupported');
        const out = await ask(host, 'lsp.diagnostics', { paths: ['README.md'] });
        expect(out.files[0]).toMatchObject({ path: 'README.md', server: null, settled: false, diagnostics: [] });
      },
      SLOW,
    );

    it('validates inputs like every tool', async () => {
      expect(code(await host.call('lsp.definition', { path: 'src/main.ts', line: 0, column: 1 }))).toBe(
        'invalid_input',
      );
      expect(code(await host.call('lsp.definition', { path: 'src/main.ts', line: 1 }))).toBe('invalid_input');
      expect(code(await host.call('lsp.diagnostics', { paths: [] }))).toBe('invalid_input');
      expect(code(await host.call('lsp.symbols', { path: 'src/main.ts', extra: true }))).toBe('invalid_input');
    });
  });

  describe('without a language server', () => {
    it(
      'announces no lsp tool and answers unsupported for each',
      async () => {
        const host = await factory(lspFixture(), false);
        try {
          expect(host.hello.protocol).toBe(formatVersion(TOOL_PROTOCOL_VERSION));
          for (const tool of TOOLS_ADDED_IN_1_4) {
            expect(host.hello.tools).not.toContain(tool);
            const input =
              tool === 'lsp.diagnostics' ? { paths: ['src/main.ts'] } : { path: 'src/main.ts', line: 1, column: 1 };
            expect(code(await host.call(tool, tool === 'lsp.symbols' ? { path: 'src/main.ts' } : input))).toBe(
              'unsupported',
            );
          }
        } finally {
          await host.cleanup();
        }
      },
      SLOW,
    );
  });
});

describe('language-server tools: the in-memory host', () => {
  it('has no language server, so it announces none', async () => {
    const host = createMemoryToolHost({ files: { 'src/a.ts': 'export const a = 1;\n' } });
    try {
      for (const tool of TOOLS_ADDED_IN_1_4) expect(host.hello().tools).not.toContain(tool);
      const result = await host.call({ id: 'm1', tool: 'lsp.symbols', input: { path: 'src/a.ts' } });
      expect(code(result)).toBe('unsupported');
    } finally {
      await host.dispose();
    }
  });
});
